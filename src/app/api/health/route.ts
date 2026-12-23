import { dbConfigured, dbReady, query } from "@/server/db";
import { json } from "@/server/http";
import { redisConfigured, redisUp } from "@/server/redis";

// Liveness/readiness probe for Docker and load balancers.
export async function GET() {
  let db = false;
  if (dbConfigured() && (await dbReady())) {
    try {
      await query("SELECT 1");
      db = true;
    } catch {
      db = false;
    }
  }
  // Redis is optional: report it, but the app stays healthy without it
  const redis = redisConfigured() ? (redisUp() ? "up" : "down") : "off";
  return json({ ok: true, db, redis, time: Date.now() });
}
