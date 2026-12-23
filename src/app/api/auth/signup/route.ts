import { signUp } from "@/server/auth";
import { clientIp, currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin, startSession } from "@/server/http";

/** Create an account. A guest signing up keeps their id and results. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  if (!(await allow("signup", 5, 0.02, clientIp(req)))) return fail("Too many sign-ups from this network. Try again later.", 429);
  const current = await currentUser();
  if (current && !current.guest) return fail("You are already signed in.", 400);
  const body = await readJson(req);
  const user = await signUp(current, body.name, body.email, body.password);
  await startSession(user.id);
  return json({ user });
});
