import { cookies } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { googleSignIn, mergeGuestInto } from "@/server/auth";
import { OAUTH_COOKIE, exchangeCode, googleConfig, readAttempt } from "@/server/google";
import { currentUser, requireDb, startSession } from "@/server/http";

const back = (why: string) => new Response(null, { status: 303, headers: { Location: `/play?auth=${why}`, "Cache-Control": "no-store" } });

const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Google sends the browser back here: check the attempt, swap the code, then sign in and return to the game. */
export async function GET(req: Request): Promise<Response> {
  const cfg = googleConfig();
  if (!cfg || (await requireDb())) return back("unavailable");
  const jar = await cookies();
  const attempt = readAttempt(jar.get(OAUTH_COOKIE)?.value);
  jar.delete({ name: OAUTH_COOKIE, path: "/api/auth/google" });
  const q = new URL(req.url).searchParams;
  if (q.get("error")) return back("cancelled");
  const state = q.get("state") ?? "", code = q.get("code") ?? "";
  // no cookie (expired, another browser) or a state that isn't ours: start again
  if (!attempt || !sameText(state, attempt.state) || !code || code.length > 2048) return back("expired");
  try {
    const id = await exchangeCode(cfg, code, attempt.verifier);
    const current = await currentUser();
    const { user, mergeGuest } = await googleSignIn(current, id);
    if (mergeGuest) await mergeGuestInto(mergeGuest, user.id);
    await startSession(user.id);
    return back("google");
  } catch (e) {
    console.error("[auth] google sign-in failed:", (e as Error).message);
    return back("error");
  }
}
