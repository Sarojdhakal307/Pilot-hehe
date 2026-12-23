import { saveScore } from "@/server/results";
import { currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin } from "@/server/http";

/** Submit a Score Attack or Mission result for the global leaderboard. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  const user = await currentUser();
  if (!user) return fail("Not signed in.", 401);
  if (!(await allow("scores", 6, 0.1, user.id))) return fail("Slow down.", 429);
  const ok = await saveScore(user.id, await readJson(req));
  return ok ? json({ ok: true }) : fail("Invalid score.", 422);
});
