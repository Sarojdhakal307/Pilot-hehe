// Admin dashboard: who is an admin, and the read-only queries behind /admin. No Next.js imports:
// the custom server uses isAdminCookie to gate every /admin and /api/admin request.
import { query } from "./db";
import { SESSION_COOKIE, readCookie, userForToken, type User } from "./auth";
import { RETENTION_DAYS } from "./analytics";

/** Admins are registered accounts whose email is listed in ADMIN_EMAILS (comma separated). */
export function adminEmails(): Set<string> {
  return new Set((process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
}

export function isAdmin(user: User | null): boolean {
  if (!user || user.guest || !user.email) return false;
  return adminEmails().has(user.email.toLowerCase());
}

/** The admin behind a raw Cookie header, or null. */
export async function adminForCookie(cookieHeader: string | undefined): Promise<User | null> {
  if (!adminEmails().size) return null;
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  if (!token) return null;
  try {
    const user = await userForToken(token);
    return isAdmin(user) ? user : null;
  } catch {
    return null;
  }
}

export function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/") || pathname === "/api/admin" || pathname.startsWith("/api/admin/");
}

/** Every admin action is logged. */
export async function logAdmin(adminId: string, action: string, target: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await query("INSERT INTO admin_log (admin_id, action, target, detail) VALUES ($1, $2, $3, $4)", [adminId, action, target, JSON.stringify(detail)]);
}

const num = (v: unknown) => Number(v ?? 0);

// ---------------------------------------------------------------- overview

export async function overview() {
  const [act] = await query(`
    SELECT
      count(DISTINCT visitor) FILTER (WHERE at >= now() - interval '1 day') AS dau,
      count(DISTINCT visitor) FILTER (WHERE at >= now() - interval '7 days') AS wau,
      count(DISTINCT visitor) AS mau,
      count(DISTINCT visitor) FILTER (WHERE name = 'session_start' AND (props->>'first')::boolean AND at >= now() - interval '7 days') AS new7,
      count(DISTINCT session) FILTER (WHERE at >= now() - interval '7 days') AS sessions7,
      count(DISTINCT visitor) FILTER (WHERE at >= now() - interval '5 minutes') AS recent
    FROM analytics_events WHERE at >= now() - interval '30 days'`);
  const [len] = await query(`
    SELECT avg((props->>'secs')::numeric) AS avg_secs FROM analytics_events
    WHERE name = 'session_end' AND at >= now() - interval '7 days' AND (props->>'secs')::numeric BETWEEN 1 AND 86400`);
  // daily actives: raw events for the last 30 days, the daily summary before that
  const days = await query<{ day: string; active: string; new: string }>(`
    SELECT day::text, active, new FROM (
      SELECT (at AT TIME ZONE 'UTC')::date AS day, count(DISTINCT visitor) AS active,
        count(DISTINCT visitor) FILTER (WHERE name = 'session_start' AND (props->>'first')::boolean) AS new
      FROM analytics_events GROUP BY 1
      UNION ALL
      SELECT day, max(value) FILTER (WHERE metric = 'active'), coalesce(max(value) FILTER (WHERE metric = 'new'), 0)
      FROM analytics_daily WHERE metric IN ('active', 'new') AND day >= current_date - 90 GROUP BY day
    ) d ORDER BY day`);
  const wau = num(act?.wau), new7 = num(act?.new7);
  return {
    dau: num(act?.dau), wau, mau: num(act?.mau),
    newPlayers7: new7, returning7: Math.max(0, wau - new7),
    sessions7: num(act?.sessions7), avgSessionSecs: Math.round(num(len?.avg_secs)),
    sendingLast5Min: num(act?.recent),
    online: liveRooms().reduce((n, r) => n + r.players, 0),
    days: days.map((d) => ({ day: d.day, active: num(d.active), new: num(d.new) })),
  };
}

// ---------------------------------------------------------------- modes and features

export async function features() {
  const rows = await query<{ name: string; key: string; n: string }>(`
    SELECT name, coalesce(props->>'mode', props->>'f', props->>'key', props->>'aircraft', '') AS key, count(*) AS n
    FROM analytics_events
    WHERE name IN ('mode', 'feature', 'setting', 'aircraft') AND at >= now() - interval '30 days'
    GROUP BY 1, 2 ORDER BY n DESC`);
  const paints = await query<{ key: string; n: string }>(`
    SELECT props->>'paint' AS key, count(*) AS n FROM analytics_events
    WHERE name = 'aircraft' AND at >= now() - interval '30 days' GROUP BY 1 ORDER BY n DESC LIMIT 15`);
  const pick = (name: string) => rows.filter((r) => r.name === name).map((r) => ({ key: r.key, n: num(r.n) }));
  return { modes: pick("mode"), features: pick("feature"), settings: pick("setting"), aircraft: pick("aircraft"), paints: paints.map((r) => ({ key: r.key, n: num(r.n) })) };
}

// ---------------------------------------------------------------- funnel

export async function funnel() {
  const [r] = await query(`
    SELECT
      count(DISTINCT session) FILTER (WHERE name = 'load') AS load,
      count(DISTINCT session) FILTER (WHERE name = 'funnel' AND props->>'step' = 'menu') AS menu,
      count(DISTINCT session) FILTER (WHERE name = 'funnel' AND props->>'step' = 'flight') AS flight,
      count(DISTINCT session) FILTER (WHERE name = 'funnel' AND props->>'step' = 'takeoff') AS takeoff,
      count(DISTINCT session) FILTER (WHERE name = 'funnel' AND props->>'step' IN ('landmark', 'gate')) AS goal
    FROM analytics_events WHERE at >= now() - interval '30 days'`);
  return [
    { step: "Loaded", n: num(r?.load) },
    { step: "Reached the menu", n: num(r?.menu) },
    { step: "Started a flight", n: num(r?.flight) },
    { step: "Took off", n: num(r?.takeoff) },
    { step: "First landmark or gate", n: num(r?.goal) },
  ];
}

// ---------------------------------------------------------------- live (server memory)

interface LiveRoomSource { code: string; mode: string; phase: string; size: number; createdAt: number; isPublic: boolean }

export function liveRooms(): { code: string; mode: string; phase: string; players: number; ageMin: number; public: boolean }[] {
  const m = (globalThis as { [k: symbol]: unknown })[Symbol.for("himaljet.rooms")] as { rooms: Map<string, LiveRoomSource> } | undefined;
  if (!m) return [];
  const now = Date.now();
  return [...m.rooms.values()].map((r) => ({
    code: r.code, mode: r.mode, phase: r.phase, players: r.size, ageMin: Math.round((now - r.createdAt) / 60000), public: r.isPublic,
  })).sort((a, b) => b.players - a.players);
}

// ---------------------------------------------------------------- performance

export async function performance() {
  const load = await query<{ device: string; n: string; p50: string; p90: string }>(`
    SELECT device, count(*) AS n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'ms')::numeric) AS p50,
      percentile_cont(0.9) WITHIN GROUP (ORDER BY (props->>'ms')::numeric) AS p90
    FROM analytics_events WHERE name = 'load' AND at >= now() - interval '30 days' GROUP BY device ORDER BY n DESC`);
  const fps = await query<{ device: string; tier: string; s60: string; s30: string; s0: string }>(`
    SELECT props->>'device' AS device, props->>'tier' AS tier,
      sum((props->>'s60')::numeric) AS s60, sum((props->>'s30')::numeric) AS s30, sum((props->>'s0')::numeric) AS s0
    FROM analytics_events WHERE name = 'perf' AND at >= now() - interval '30 days' GROUP BY 1, 2 ORDER BY 1, 2`);
  const [auto] = await query(`SELECT count(*) AS n, count(DISTINCT session) AS sessions FROM analytics_events WHERE name = 'quality_auto' AND at >= now() - interval '30 days'`);
  return {
    load: load.map((r) => ({ device: r.device, n: num(r.n), p50: Math.round(num(r.p50)), p90: Math.round(num(r.p90)) })),
    fps: fps.map((r) => ({ device: r.device ?? "?", tier: num(r.tier), s60: num(r.s60), s30: num(r.s30), s0: num(r.s0) })),
    autoSteps: num(auto?.n), autoSessions: num(auto?.sessions),
  };
}

// ---------------------------------------------------------------- errors

export async function errors() {
  const rows = await query<{ kind: string; msg: string; n: string; sessions: string; first: Date; last: Date }>(`
    SELECT props->>'kind' AS kind, props->>'msg' AS msg, count(*) AS n, count(DISTINCT session) AS sessions, min(at) AS first, max(at) AS last
    FROM analytics_events WHERE name = 'error' AND at >= now() - interval '30 days'
    GROUP BY 1, 2 ORDER BY n DESC LIMIT 50`);
  return rows.map((r) => ({ kind: r.kind, msg: r.msg, n: num(r.n), sessions: num(r.sessions), first: new Date(r.first).toISOString(), last: new Date(r.last).toISOString() }));
}

// ---------------------------------------------------------------- players (registered only)

export async function findPlayers(q: string) {
  const term = q.trim().slice(0, 64);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query<{ id: string; name: string; email: string; created_at: Date; last_seen_at: Date }>(`
    SELECT id, name, email, created_at, last_seen_at FROM users
    WHERE NOT is_guest AND (name ILIKE $1 OR email ILIKE $1) ORDER BY last_seen_at DESC LIMIT 20`, [like]);
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, created: new Date(r.created_at).toISOString(), lastSeen: new Date(r.last_seen_at).toISOString() }));
}

export async function playerDetail(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [u] = await query<{ id: string; name: string; email: string; created_at: Date; last_seen_at: Date }>(
    "SELECT id, name, email, created_at, last_seen_at FROM users WHERE id = $1 AND NOT is_guest", [id]);
  if (!u) return null;
  const sessions = await query<{ session: string; started: Date; ended: Date; device: string; events: string }>(`
    SELECT session, min(at) AS started, max(at) AS ended, max(device) AS device, count(*) AS events
    FROM analytics_events WHERE user_id = $1 GROUP BY session ORDER BY started DESC LIMIT 15`, [id]);
  const modes = await query<{ key: string; n: string }>(`
    SELECT props->>'mode' AS key, count(*) AS n FROM analytics_events WHERE user_id = $1 AND name = 'mode' GROUP BY 1 ORDER BY n DESC`, [id]);
  const scores = await query<{ id: string; mode: string; score: number; created_at: Date }>(
    "SELECT id::text, mode, score, created_at FROM scores WHERE user_id = $1 ORDER BY score DESC LIMIT 10", [id]);
  const races = await query<{ id: string; course: string; laps: number; time_ms: number; online: boolean; created_at: Date }>(
    "SELECT id::text, course, laps, time_ms, online, created_at FROM race_results WHERE user_id = $1 AND time_ms IS NOT NULL ORDER BY time_ms LIMIT 10", [id]);
  return {
    user: { id: u.id, name: u.name, email: u.email, created: new Date(u.created_at).toISOString(), lastSeen: new Date(u.last_seen_at).toISOString() },
    sessions: sessions.map((s) => ({ started: new Date(s.started).toISOString(), mins: Math.round((+new Date(s.ended) - +new Date(s.started)) / 60000), device: s.device, events: num(s.events) })),
    modes: modes.map((m) => ({ key: m.key, n: num(m.n) })),
    scores: scores.map((s) => ({ id: s.id, mode: s.mode, score: s.score, at: new Date(s.created_at).toISOString() })),
    races: races.map((r) => ({ id: r.id, course: r.course, laps: r.laps, timeMs: r.time_ms, online: r.online, at: new Date(r.created_at).toISOString() })),
  };
}

// ---------------------------------------------------------------- moderation

/** Remove one leaderboard entry. Returns false if there was nothing to remove. */
export async function removeEntry(admin: User, kind: "score" | "race", id: string, reason: string): Promise<boolean> {
  if (!/^\d{1,18}$/.test(id)) return false;
  const table = kind === "score" ? "scores" : "race_results";
  const rows = await query<{ user_id: string }>(`DELETE FROM ${table} WHERE id = $1 RETURNING user_id`, [id]);
  if (!rows.length) return false;
  await logAdmin(admin.id, `remove_${kind}`, id, { user: rows[0].user_id, reason: reason.slice(0, 200) });
  return true;
}

export async function adminLog() {
  const rows = await query<{ at: Date; action: string; target: string | null; detail: unknown; name: string | null }>(`
    SELECT l.at, l.action, l.target, l.detail, u.name FROM admin_log l LEFT JOIN users u ON u.id = l.admin_id ORDER BY l.at DESC LIMIT 50`);
  return rows.map((r) => ({ at: new Date(r.at).toISOString(), action: r.action, target: r.target, detail: r.detail, admin: r.name }));
}

export const ADMIN_RETENTION_DAYS = RETENTION_DAYS;
