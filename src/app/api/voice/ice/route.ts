import { allow, clientIp, currentUser, fail, handle, json } from "@/server/http";
import { dbConfigured, dbReady } from "@/server/db";
import { TURN_TTL_S, iceServers, turnConfigured } from "@/server/turn";

/** ICE servers for voice chat. TURN relay credentials only go to signed-in players (guests included). */
export const GET = handle(async (req) => {
  if (!(await allow("ice", 20, 0.2, clientIp(req)))) return fail("Too many requests.", 429);
  let id = "anon";
  if (turnConfigured()) {
    // without a database the game runs with temporary names: no TURN for anonymous callers then
    const user = dbConfigured() && (await dbReady()) ? await currentUser() : null;
    if (!user) return json({ iceServers: iceServers("anon").filter((s) => !s.username), ttl: TURN_TTL_S });
    id = user.id;
  }
  return json({ iceServers: iceServers(id), ttl: TURN_TTL_S });
});
