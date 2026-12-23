// No Next.js imports here: the game socket server (bundled into dist/server.mjs) uses this too.
import { redis } from "./redis";

/** Token bucket per key (IP or user). In-memory: fine for a single app instance. */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(private capacity: number, private perSecond: number) {}
  take(key: string, cost = 1): boolean {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, at: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.perSecond);
    b.at = now;
    const ok = b.tokens >= cost;
    if (ok) b.tokens -= cost;
    this.buckets.set(key, b);
    if (this.buckets.size > 20000) this.buckets.clear(); // crude memory cap
    return ok;
  }
}

const KEY = Symbol.for("himaljet.limits");
type G = typeof globalThis & { [KEY]?: Record<string, RateLimiter> };
/** Named in-memory limiters on globalThis, so dev hot reloads don't reset them. */
export function limiter(name: string, capacity: number, perSecond: number): RateLimiter {
  const g = globalThis as G;
  const all = (g[KEY] ??= {});
  return (all[name] ??= new RateLimiter(capacity, perSecond));
}

/**
 * Rate limit `key` under the bucket `name`: shared in Redis when it's up (so limits hold across restarts
 * and instances), otherwise per process in memory.
 */
export async function allow(name: string, capacity: number, perSecond: number, key: string): Promise<boolean> {
  const r = redis();
  if (r && r.status === "ready") {
    try {
      return (await r.hjTake(`rl:${name}:${key}`, capacity, perSecond, Date.now())) === 1;
    } catch { /* fall through to memory */ }
  }
  return limiter(name, capacity, perSecond).take(key);
}
