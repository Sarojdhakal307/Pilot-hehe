// Usage analytics on the server: store validated batches, and roll events older than 30 days into
// daily totals. No Next.js imports: the custom server runs the rollup timer.
import { query, withTx } from "./db";
import type { EventName, EventProps } from "../game/analytics/events";

/** Raw events are kept this many days, then summarised into analytics_daily and deleted. */
export const RETENTION_DAYS = 30;

export interface StoredBatch {
  visitor: string;
  session: string;
  device: string;
  userId: string | null;
  country: string | null;
  events: { name: EventName; ageMs: number; props: EventProps }[];
}

/** One INSERT per batch. Event times are "now minus age", so the client's clock never matters. */
export async function storeBatch(b: StoredBatch): Promise<number> {
  if (!b.events.length) return 0;
  const rows = b.events.map((e) => ({ age: e.ageMs, name: e.name, props: e.props }));
  await query(
    `INSERT INTO analytics_events (at, visitor, session, user_id, name, props, device, country)
     SELECT now() - make_interval(secs => r.age / 1000.0), $2, $3, $4, r.name, r.props, $5, $6
     FROM jsonb_to_recordset($1::jsonb) AS r(age double precision, name text, props jsonb)`,
    [JSON.stringify(rows), b.visitor, b.session, b.userId, b.device, b.country],
  );
  return rows.length;
}

/**
 * Daily totals kept forever (small): active visitors, new visitors, sessions, session seconds,
 * and counts per event key. Written for whole days older than the retention window, in the same
 * transaction that deletes those events, so nothing is counted twice or lost.
 */
const ROLLUP_SQL = `
  WITH old AS (
    SELECT * FROM analytics_events WHERE at < $1
  ), totals AS (
    SELECT (at AT TIME ZONE 'UTC')::date AS day, 'active' AS metric, '' AS key, count(DISTINCT visitor) AS value FROM old GROUP BY 1
    UNION ALL
    SELECT (at AT TIME ZONE 'UTC')::date, 'new', '', count(DISTINCT visitor) FROM old WHERE name = 'session_start' AND (props->>'first')::boolean GROUP BY 1
    UNION ALL
    SELECT (at AT TIME ZONE 'UTC')::date, 'sessions', '', count(DISTINCT session) FROM old GROUP BY 1
    UNION ALL
    SELECT (at AT TIME ZONE 'UTC')::date, 'session_secs', '', coalesce(sum((props->>'secs')::numeric), 0)::bigint FROM old WHERE name = 'session_end' GROUP BY 1
    UNION ALL
    SELECT (at AT TIME ZONE 'UTC')::date, 'event:' || name,
      coalesce(props->>'mode', props->>'f', props->>'key', props->>'step', props->>'aircraft', props->>'kind', ''), count(*)
    FROM old WHERE name IN ('mode', 'feature', 'setting', 'funnel', 'aircraft', 'error', 'quality_auto') GROUP BY 1, 2, 3
  ), ins AS (
    INSERT INTO analytics_daily (day, metric, key, value)
    SELECT day, metric, key, value FROM totals
    ON CONFLICT (day, metric, key) DO UPDATE SET value = analytics_daily.value + EXCLUDED.value
    RETURNING 1
  )
  SELECT count(*)::int AS n FROM ins
`;

/** Cutoff for rollup: midnight UTC, RETENTION_DAYS days ago (whole days only). */
export function rollupCutoff(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d.setUTCDate(d.getUTCDate() - RETENTION_DAYS);
  return d;
}

/** Summarise and delete old events. Safe to run from several processes: one wins the lock. */
export async function rollupAnalytics(now = new Date()): Promise<{ rows: number; deleted: number } | null> {
  const cutoff = rollupCutoff(now);
  return withTx(async (c) => {
    const { rows: lock } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock(724002) AS ok");
    if (!lock[0]?.ok) return null;
    const { rows } = await c.query<{ n: number }>(ROLLUP_SQL, [cutoff]);
    const del = await c.query("DELETE FROM analytics_events WHERE at < $1", [cutoff]);
    return { rows: rows[0]?.n ?? 0, deleted: del.rowCount ?? 0 };
  });
}

/** Hourly rollup in the long-running server process. */
export function startAnalyticsRollup(log: (msg: string) => void): () => void {
  const run = () => {
    rollupAnalytics()
      .then((r) => { if (r && r.deleted) log(`[analytics] rolled up ${r.deleted} events into ${r.rows} daily rows`); })
      .catch((e: Error) => log(`[analytics] rollup failed: ${e.message}`));
  };
  const first = setTimeout(run, 60_000);
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref?.();
  first.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
