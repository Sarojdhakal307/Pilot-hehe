import { logIn, mergeGuestInto } from "@/server/auth";
import { clientIp, currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin, startSession } from "@/server/http";

/** Log in. Results earned as a guest on this device move to the account. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  if (!(await allow("login", 8, 0.05, clientIp(req)))) return fail("Too many attempts. Wait a minute and try again.", 429);
  const body = await readJson(req);
  const user = await logIn(body.email, body.password);
  const current = await currentUser();
  if (current?.guest) await mergeGuestInto(current.id, user.id);
  await startSession(user.id);
  return json({ user });
});
