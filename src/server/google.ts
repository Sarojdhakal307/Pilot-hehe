// Google sign-in (OpenID Connect, authorization code flow with PKCE). The browser is sent to Google
// and back to /api/auth/google/callback; the server swaps the code for an ID token directly with
// Google, so the token's claims are trusted without checking its signature (OIDC Core 3.1.3.7: a
// token received straight from the token endpoint over TLS). No client library needed.
import { createHash, randomBytes } from "node:crypto";

export const OAUTH_COOKIE = "hj_oauth";
/** Seconds the browser has to come back from Google. */
export const OAUTH_TTL_S = 600;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

export interface GoogleConfig { clientId: string; clientSecret: string; redirectUri: string }

/** Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and PUBLIC_URL (e.g. https://pilot.example.com) to turn it on. */
export function googleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim(), clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const base = process.env.PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!clientId || !clientSecret || !base || !/^https?:\/\/[^/]+$/.test(base)) return null;
  return { clientId, clientSecret, redirectUri: `${base}/api/auth/google/callback` };
}

export const googleConfigured = () => googleConfig() !== null;

const b64url = (b: Buffer) => b.toString("base64url");

/** A fresh state (CSRF check) and PKCE verifier for one sign-in attempt. */
export function newAttempt(): { state: string; verifier: string } {
  return { state: b64url(randomBytes(24)), verifier: b64url(randomBytes(48)) };
}

export function authUrl(cfg: GoogleConfig, state: string, verifier: string): string {
  const p = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: b64url(createHash("sha256").update(verifier).digest()),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${AUTH_URL}?${p}`;
}

/** The short-lived cookie that carries state and verifier through the round trip: "state.verifier". */
export const attemptCookie = (state: string, verifier: string) => `${state}.${verifier}`;
export function readAttempt(v: string | undefined): { state: string; verifier: string } | null {
  const m = v?.match(/^([A-Za-z0-9_-]{20,64})\.([A-Za-z0-9_-]{43,128})$/);
  return m ? { state: m[1], verifier: m[2] } : null;
}

export interface GoogleIdentity { sub: string; email: string; name: string | null }

/**
 * Checks the ID token's claims: issued by Google, for this app, not expired, with a verified email.
 * Returns null for anything else.
 */
export function identityFromIdToken(idToken: unknown, clientId: string, nowS = Date.now() / 1000): GoogleIdentity | null {
  if (typeof idToken !== "string") return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  const aud = c.aud, exp = Number(c.exp);
  if (!ISSUERS.has(String(c.iss))) return null;
  if (aud !== clientId && !(Array.isArray(aud) && aud.includes(clientId))) return null;
  if (!Number.isFinite(exp) || exp < nowS - 60) return null;
  if (typeof c.sub !== "string" || !/^[0-9A-Za-z_-]{1,255}$/.test(c.sub)) return null;
  if (typeof c.email !== "string" || (c.email_verified !== true && c.email_verified !== "true")) return null;
  const name = typeof c.given_name === "string" ? c.given_name : typeof c.name === "string" ? c.name : null;
  return { sub: c.sub, email: c.email.trim().toLowerCase(), name };
}

/** Swaps the code from the callback for the user's identity. Throws on a refused or broken exchange. */
export async function exchangeCode(cfg: GoogleConfig, code: string, verifier: string): Promise<GoogleIdentity> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri,
      grant_type: "authorization_code", code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const body = (await res.json().catch(() => ({}))) as { id_token?: unknown; error?: string };
  if (!res.ok) throw new Error(`google token exchange failed: ${res.status} ${body.error ?? ""}`.trim());
  const id = identityFromIdToken(body.id_token, cfg.clientId);
  if (!id) throw new Error("google id token rejected");
  return id;
}
