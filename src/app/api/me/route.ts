import { updateProfile } from "@/server/auth";
import { userStats } from "@/server/results";
import { pilotSummary } from "@/server/progress";
import { currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin } from "@/server/http";
import { dbConfigured, dbReady } from "@/server/db";
import { googleConfigured } from "@/server/google";

/** Who am I? Also tells the client whether online features are available at all. */
export const GET = handle(async () => {
  const online = dbConfigured() && (await dbReady());
  if (!online) return json({ online: false, google: false, user: null, stats: null, progress: null });
  const google = googleConfigured();
  const user = await currentUser();
  if (!user) return json({ online: true, google, user, stats: null, progress: null });
  const [stats, progress] = await Promise.all([userStats(user.id), pilotSummary(user.id)]);
  return json({ online: true, google, user, stats, progress });
});

export const PATCH = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  const user = await currentUser();
  if (!user) return fail("Not signed in.", 401);
  if (!(await allow("profile", 10, 0.2, user.id))) return fail("Too many changes. Wait a minute.", 429);
  const body = await readJson(req);
  return json({ user: await updateProfile(user, body.name, body.color) });
});
