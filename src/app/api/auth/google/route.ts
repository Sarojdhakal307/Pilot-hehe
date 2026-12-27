import { cookies, headers } from "next/headers";
import { OAUTH_COOKIE, OAUTH_TTL_S, attemptCookie, authUrl, googleConfig, newAttempt } from "@/server/google";
import { allow, clientIp, requireDb } from "@/server/http";

const back = (why: string) => new Response(null, { status: 303, headers: { Location: `/play?auth=${why}`, "Cache-Control": "no-store" } });

/** Starts Google sign-in: remembers this attempt in a short-lived cookie and sends the browser to Google. */
export async function GET(req: Request): Promise<Response> {
  const cfg = googleConfig();
  if (!cfg || (await requireDb())) return back("unavailable");
  if (!(await allow("google", 10, 0.1, clientIp(req)))) return back("busy");
  const { state, verifier } = newAttempt();
  const https = (await headers()).get("x-forwarded-proto")?.split(",")[0]?.trim() === "https" || cfg.redirectUri.startsWith("https:");
  (await cookies()).set(OAUTH_COOKIE, attemptCookie(state, verifier), {
    httpOnly: true,
    // lax: the cookie comes back on Google's top-level redirect to the callback
    sameSite: "lax",
    secure: process.env.COOKIE_SECURE === "false" ? false : https,
    path: "/api/auth/google",
    maxAge: OAUTH_TTL_S,
  });
  return new Response(null, { status: 303, headers: { Location: authUrl(cfg, state, verifier), "Cache-Control": "no-store" } });
}
