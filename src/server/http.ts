// Helpers shared by the /api route handlers.
import { cookies, headers } from "next/headers";
import { dbConfigured, dbReady } from "./db";
import { AuthError, SESSION_COOKIE, createSession, sessionCookieOptions, userForToken, type User } from "./auth";
import { RateLimiter, allow, limiter } from "./ratelimit";
import { isAdmin } from "./admin";

export { RateLimiter, allow, limiter };

export function clientIp(req: Request): string {
  // trust the first X-Forwarded-For hop only when running behind our own reverse proxy
  const fwd = process.env.TRUST_PROXY === "true" ? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
  return fwd || req.headers.get("x-real-ip") || "local";
}

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

export const fail = (message: string, status = 400) => json({ error: message }, status);

/** Ensures the database is up before an API call runs; returns a 503 response otherwise. */
export async function requireDb(): Promise<Response | null> {
  if (!dbConfigured()) return fail("Online features are not configured on this server (no DATABASE_URL).", 503);
  return (await dbReady()) ? null : fail("Database unavailable. Try again shortly.", 503);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION_COOKIE)?.value;
}

export async function currentUser(): Promise<User | null> {
  return userForToken(await sessionToken());
}

export async function startSession(userId: string): Promise<void> {
  const { token, expires } = await createSession(userId);
  const h = await headers();
  const https = h.get("x-forwarded-proto")?.split(",")[0]?.trim() === "https";
  (await cookies()).set(SESSION_COOKIE, token, sessionCookieOptions(expires, https));
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > 8192) throw new AuthError("Request too large.");
  try {
    const v = (await req.json()) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Wraps a handler: maps AuthError to 400 and anything else to a logged 500. */
export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof AuthError) return fail(e.message, 400);
      console.error("[api]", e);
      return fail("Something went wrong on the server.", 500);
    }
  };
}

/**
 * The signed-in admin, or a 403 response. Every admin route calls this, on top of the gate in the
 * custom server, so a missing gate can't open the dashboard.
 */
export async function requireAdmin(): Promise<{ admin: User } | { denied: Response }> {
  const denied = fail("Forbidden.", 403);
  if (!dbConfigured() || !(await dbReady())) return { denied };
  const user = await currentUser();
  return isAdmin(user) ? { admin: user! } : { denied };
}

/** Country code set by a trusted reverse proxy or CDN, if any. Never the IP itself. */
export function countryOf(req: Request): string | null {
  if (process.env.TRUST_PROXY !== "true") return null;
  const c = req.headers.get("cf-ipcountry") ?? req.headers.get("x-country-code");
  return c && /^[A-Z]{2}$/.test(c) && c !== "XX" ? c : null;
}

/** Only accept state-changing requests from our own pages (defence in depth on top of SameSite=Lax). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser clients and same-origin GET navigations
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}
