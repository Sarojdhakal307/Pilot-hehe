import { LIMITS, parseBatch } from "@/game/analytics/events";
import { storeBatch } from "@/server/analytics";
import { dbConfigured, dbReady } from "@/server/db";
import { allow, clientIp, countryOf, currentUser, handle, sameOrigin } from "@/server/http";

const ok = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

/**
 * Usage analytics batches from the game (see game/analytics). Known events only, small bodies,
 * rate limited. Always answers 204 so the client never retries; nothing is stored without a
 * database, or when the browser sends Do Not Track / Global Privacy Control.
 */
export const POST = handle(async (req) => {
  if (!sameOrigin(req)) return ok();
  if (req.headers.get("dnt") === "1" || req.headers.get("sec-gpc") === "1") return ok();
  if (!dbConfigured() || !(await dbReady())) return ok();
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > LIMITS.maxBodyBytes) return ok();
  const text = await req.text();
  if (text.length > LIMITS.maxBodyBytes) return ok();
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return ok(); }
  const batch = parseBatch(raw);
  if (!batch || !batch.events.length) return ok();
  // about one batch a minute per player; the IP is only a rate-limit key, never stored
  if (!(await allow("analytics", 6, 0.1, `${clientIp(req)}:${batch.visitor}`))) return ok();
  const user = await currentUser().catch(() => null);
  await storeBatch({ ...batch, userId: user && !user.guest ? user.id : null, country: countryOf(req) });
  return ok();
});
