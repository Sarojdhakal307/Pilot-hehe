import { createGuest } from "@/server/auth";
import { clientIp, currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin, startSession } from "@/server/http";

/** Play as a guest: creates a guest account and session, or returns the current user. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  const existing = await currentUser();
  if (existing) return json({ user: existing });
  if (!(await allow("guest", 10, 0.05, clientIp(req)))) return fail("Too many new players from this network. Try again later.", 429);
  const body = await readJson(req);
  const user = await createGuest(body.name);
  await startSession(user.id);
  return json({ user });
});
