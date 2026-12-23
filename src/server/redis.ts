// Redis: shared rate limits, a short-lived session cache and leaderboard caching.
// Optional and never load-bearing: without REDIS_URL, or while Redis is down, every helper falls back
// (in-memory limits, straight to Postgres), so the game keeps running.
// No Next.js imports: the bundled game server (dist/server.mjs) uses this too. The client lives on
// globalThis so the custom server and the route handlers share one connection.
import { Redis } from "ioredis";

const KEY = Symbol.for("himaljet.redis");
type G = typeof globalThis & { [KEY]?: { client: Redis | null; warned: boolean } };
const g = globalThis as G;

/** Token bucket in one round trip: refill by elapsed time, take one if available. */
const TAKE_LUA = `
local cap = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local b = redis.call('HMGET', KEYS[1], 't', 'a')
local tokens = tonumber(b[1]) or cap
local at = tonumber(b[2]) or now
tokens = math.min(cap, tokens + math.max(0, now - at) / 1000 * rate)
local ok = 0
if tokens >= 1 then tokens = tokens - 1; ok = 1 end
redis.call('HSET', KEYS[1], 't', tostring(tokens), 'a', tostring(now))
redis.call('PEXPIRE', KEYS[1], math.ceil(cap / rate * 1000) + 1000)
return ok
`;

type WithTake = Redis & { hjTake(key: string, cap: number, rate: number, now: number): Promise<number> };

export function redisConfigured(): boolean {
  return !!process.env.REDIS_URL;
}

export function redis(): WithTake | null {
  const state = (g[KEY] ??= { client: null, warned: false });
  if (!process.env.REDIS_URL) return null;
  if (!state.client) {
    const c = new Redis(process.env.REDIS_URL, {
      // fail fast instead of queueing while disconnected: callers fall back
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 3000,
      retryStrategy: (n) => Math.min(5000, 200 * n),
      keyPrefix: "hj:",
    });
    c.defineCommand("hjTake", { numberOfKeys: 1, lua: TAKE_LUA });
    c.on("ready", () => { state.warned = false; console.log("> redis ready"); });
    c.on("error", (e) => {
      if (!state.warned) console.error("[redis]", e.message, "(falling back until it's back)");
      state.warned = true;
    });
    state.client = c;
  }
  return state.client as WithTake;
}

/** Connected and usable right now. */
export function redisUp(): boolean {
  return redis()?.status === "ready";
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const r = redis();
  if (!r || r.status !== "ready") return null;
  try {
    const v = await r.get(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const r = redis();
  if (!r || r.status !== "ready") return;
  try {
    await r.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch { /* cache only */ }
}

export async function cacheDel(...keys: string[]): Promise<void> {
  const r = redis();
  if (!r || r.status !== "ready" || !keys.length) return;
  try {
    await r.del(...keys);
  } catch { /* entries expire on their own */ }
}

export async function closeRedis(): Promise<void> {
  const c = g[KEY]?.client;
  if (!c) return;
  g[KEY]!.client = null;
  try { await c.quit(); } catch { c.disconnect(); }
}
