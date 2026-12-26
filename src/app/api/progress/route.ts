import { pilotSummary, setTitle } from "@/server/progress";
import { currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin } from "@/server/http";

/** The signed-in pilot's verified progress (online play the server refereed). */
export const GET = handle(async () => {
  const down = await requireDb();
  if (down) return down;
  const user = await currentUser();
  if (!user) return fail("Not signed in.", 401);
  return json({ progress: await pilotSummary(user.id) });
});

/** Pick the callsign title other pilots see. Only titles the verified level has earned are accepted. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  const user = await currentUser();
  if (!user) return fail("Not signed in.", 401);
  if (!(await allow("progress", 10, 0.2, user.id))) return fail("Too many changes. Wait a minute.", 429);
  const body = await readJson(req);
  const progress = await setTitle(user.id, body.title);
  return progress ? json({ progress }) : fail("That title needs a higher verified level.", 422);
});
