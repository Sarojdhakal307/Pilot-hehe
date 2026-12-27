// PostgreSQL access. One pool per process, shared by the custom server (WebSocket game server) and
// the Next.js route handlers, which run in the same Node process but in a separate module graph:
// the pool therefore lives on globalThis.
import pg from "pg";

const KEY = Symbol.for("himaljet.pg");
type G = typeof globalThis & { [KEY]?: { pool: pg.Pool | null; ready: Promise<boolean> | null } };
const g = globalThis as G;

export function dbConfigured(): boolean {
  return !!process.env.DATABASE_URL;
}

export function pool(): pg.Pool {
  const state = (g[KEY] ??= { pool: null, ready: null });
  if (!state.pool) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    state.pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    state.pool.on("error", (e) => console.error("[db] idle client error:", e.message));
  }
  return state.pool;
}

export async function query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<R[]> {
  const res = await pool().query<R>(text, params);
  return res.rows;
}

export async function withTx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Ordered, append-only schema migrations. Never edit a shipped entry; add a new one. */
const MIGRATIONS: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
      CREATE TABLE users (
        id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name          text NOT NULL,
        email         text,
        password_hash text,
        is_guest      boolean NOT NULL DEFAULT true,
        color         integer NOT NULL DEFAULT 14423100,
        created_at    timestamptz NOT NULL DEFAULT now(),
        last_seen_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;

      CREATE TABLE sessions (
        token_hash  text PRIMARY KEY,
        user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at  timestamptz NOT NULL DEFAULT now(),
        expires_at  timestamptz NOT NULL
      );
      CREATE INDEX sessions_user_idx ON sessions (user_id);
      CREATE INDEX sessions_expiry_idx ON sessions (expires_at);

      CREATE TABLE races (
        id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        course      text NOT NULL,
        laps        integer NOT NULL,
        room_code   text,
        players     integer NOT NULL,
        started_at  timestamptz NOT NULL,
        finished_at timestamptz NOT NULL DEFAULT now()
      );

      -- one row per racer per race; solo time trials have race_id NULL
      CREATE TABLE race_results (
        id          bigserial PRIMARY KEY,
        race_id     uuid REFERENCES races(id) ON DELETE CASCADE,
        user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        course      text NOT NULL,
        laps        integer NOT NULL,
        time_ms     integer,
        place       integer,
        gates       integer NOT NULL DEFAULT 0,
        online      boolean NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX race_results_board_idx ON race_results (course, laps, time_ms) WHERE time_ms IS NOT NULL;
      CREATE INDEX race_results_user_idx ON race_results (user_id, course, laps);

      CREATE TABLE scores (
        id          bigserial PRIMARY KEY,
        user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        mode        text NOT NULL,
        score       integer NOT NULL,
        duration_s  integer NOT NULL,
        max_speed   integer NOT NULL,
        himals      integer NOT NULL,
        created_at  timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX scores_board_idx ON scores (mode, score DESC);
    `,
  },
  {
    // Phase 5: usage analytics and the admin log. Additive only.
    version: 2,
    sql: `
      -- raw events, kept 30 days, then rolled into analytics_daily (see server/analytics.ts)
      CREATE TABLE analytics_events (
        id          bigserial PRIMARY KEY,
        at          timestamptz NOT NULL DEFAULT now(),
        visitor     text NOT NULL,
        session     text NOT NULL,
        user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
        name        text NOT NULL,
        props       jsonb NOT NULL DEFAULT '{}'::jsonb,
        device      text NOT NULL,
        country     text
      );
      CREATE INDEX analytics_events_at_idx ON analytics_events (at);
      CREATE INDEX analytics_events_name_at_idx ON analytics_events (name, at);
      CREATE INDEX analytics_events_user_idx ON analytics_events (user_id, at) WHERE user_id IS NOT NULL;

      CREATE TABLE analytics_daily (
        day     date NOT NULL,
        metric  text NOT NULL,
        key     text NOT NULL DEFAULT '',
        value   bigint NOT NULL,
        PRIMARY KEY (day, metric, key)
      );

      CREATE TABLE admin_log (
        id        bigserial PRIMARY KEY,
        at        timestamptz NOT NULL DEFAULT now(),
        admin_id  uuid REFERENCES users(id) ON DELETE SET NULL,
        action    text NOT NULL,
        target    text,
        detail    jsonb NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX admin_log_at_idx ON admin_log (at DESC);
    `,
  },
  {
    // Phase 7: verified pilot progress (online play the server refereed). Additive only.
    version: 3,
    sql: `
      CREATE TABLE pilot_progress (
        user_id      uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        xp           integer NOT NULL DEFAULT 0,
        races        integer NOT NULL DEFAULT 0,
        race_wins    integer NOT NULL DEFAULT 0,
        podiums      integer NOT NULL DEFAULT 0,
        battles      integer NOT NULL DEFAULT 0,
        battle_wins  integer NOT NULL DEFAULT 0,
        kills        integer NOT NULL DEFAULT 0,
        title        text NOT NULL DEFAULT 'rookie',
        updated_at   timestamptz NOT NULL DEFAULT now()
      );

      -- credit online races already on record, with the same numbers as progression/xp.ts
      -- (finish 100, 3 per gate; with 2+ racers: win 120, podium 60, 15 per pilot beaten)
      INSERT INTO pilot_progress (user_id, xp, races, race_wins, podiums)
      SELECT rr.user_id,
             sum((CASE WHEN rr.time_ms IS NOT NULL THEN 100 ELSE 0 END) + 3 * greatest(rr.gates, 0)
               + (CASE WHEN r.players >= 2 AND rr.place = 1 THEN 120 WHEN r.players >= 2 AND rr.place <= 3 THEN 60 ELSE 0 END)
               + (CASE WHEN r.players >= 2 AND rr.place IS NOT NULL THEN 15 * greatest(r.players - rr.place, 0) ELSE 0 END)),
             count(*),
             count(*) FILTER (WHERE r.players >= 2 AND rr.place = 1),
             count(*) FILTER (WHERE r.players >= 2 AND rr.place <= 3)
        FROM race_results rr JOIN races r ON r.id = rr.race_id
       WHERE rr.online
       GROUP BY rr.user_id;
    `,
  },
  {
    // Google sign-in: the Google account id (the token's "sub") of accounts that use it. Additive only.
    version: 4,
    sql: `
      ALTER TABLE users ADD COLUMN google_sub text;
      CREATE UNIQUE INDEX users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;
    `,
  },
];

/** Applies pending migrations under an advisory lock, so several app replicas can start at once. */
export async function migrate(): Promise<void> {
  await withTx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(724001)");
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const { rows } = await c.query<{ version: number }>("SELECT version FROM schema_migrations");
    const done = new Set(rows.map((r) => r.version));
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue;
      await c.query(m.sql);
      await c.query("INSERT INTO schema_migrations (version) VALUES ($1)", [m.version]);
      console.log(`[db] applied migration ${m.version}`);
    }
  });
}

/** Resolves true once the database is reachable and migrated; retries while Postgres boots. */
export function dbReady(): Promise<boolean> {
  const state = (g[KEY] ??= { pool: null, ready: null });
  if (!dbConfigured()) return Promise.resolve(false);
  state.ready ??= (async () => {
    for (let attempt = 1; attempt <= 30; attempt++) {
      try {
        await migrate();
        return true;
      } catch (e) {
        console.warn(`[db] not ready (attempt ${attempt}): ${(e as Error).message}`);
        await new Promise((r) => setTimeout(r, Math.min(5000, 500 * attempt)));
      }
    }
    console.error("[db] giving up: running without persistence");
    return false;
  })();
  return state.ready;
}

export async function closeDb(): Promise<void> {
  const state = g[KEY];
  if (state?.pool) {
    await state.pool.end();
    state.pool = null;
  }
}
