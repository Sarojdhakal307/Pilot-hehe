import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { attemptCookie, authUrl, googleConfig, identityFromIdToken, newAttempt, readAttempt } from "../src/server/google";

const CLIENT = "123-abc.apps.googleusercontent.com";
const token = (claims: Record<string, unknown>) =>
  ["e30", Buffer.from(JSON.stringify(claims)).toString("base64url"), "sig"].join(".");
const good = { iss: "https://accounts.google.com", aud: CLIENT, exp: 2_000_000_000, sub: "1098765", email: "Pilot@Gmail.com", email_verified: true, given_name: "Saroj" };

describe("google sign-in", () => {
  afterEach(() => { delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; delete process.env.PUBLIC_URL; });

  it("is off until the client id, secret and public URL are all set", () => {
    expect(googleConfig()).toBeNull();
    process.env.GOOGLE_CLIENT_ID = CLIENT;
    process.env.GOOGLE_CLIENT_SECRET = "s3cret";
    expect(googleConfig()).toBeNull();
    process.env.PUBLIC_URL = "https://pilot.example.com/";
    expect(googleConfig()?.redirectUri).toBe("https://pilot.example.com/api/auth/google/callback");
    process.env.PUBLIC_URL = "https://pilot.example.com/some/path";
    expect(googleConfig()).toBeNull();
  });
  it("sends Google a PKCE challenge for the verifier, never the verifier itself", () => {
    const { state, verifier } = newAttempt();
    const u = new URL(authUrl({ clientId: CLIENT, clientSecret: "s3cret-value", redirectUri: "https://p.example/api/auth/google/callback" }, state, verifier));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("state")).toBe(state);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).toBe(createHash("sha256").update(verifier).digest("base64url"));
    expect(u.toString()).not.toContain(verifier);
    expect(u.toString()).not.toContain("s3cret-value");
    expect(u.searchParams.get("scope")).toBe("openid email profile");
  });
  it("reads back only a well-formed attempt cookie", () => {
    const a = newAttempt();
    expect(readAttempt(attemptCookie(a.state, a.verifier))).toEqual(a);
    expect(readAttempt(undefined)).toBeNull();
    expect(readAttempt("abc.def")).toBeNull();
    expect(readAttempt(`${a.state}.${a.verifier}.extra`)).toBeNull();
  });
  it("accepts a Google ID token for this app with a verified email", () => {
    expect(identityFromIdToken(token(good), CLIENT, 1_900_000_000)).toEqual({ sub: "1098765", email: "pilot@gmail.com", name: "Saroj" });
    expect(identityFromIdToken(token({ ...good, iss: "accounts.google.com", aud: [CLIENT, "other"] }), CLIENT, 1_900_000_000)?.sub).toBe("1098765");
  });
  it("rejects other issuers, other apps, expired tokens and unverified emails", () => {
    const now = 1_900_000_000;
    expect(identityFromIdToken(token({ ...good, iss: "https://evil.example" }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken(token({ ...good, aud: "someone-else" }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken(token({ ...good, exp: now - 600 }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken(token({ ...good, email_verified: false }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken(token({ ...good, email: undefined }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken(token({ ...good, sub: "" }), CLIENT, now)).toBeNull();
    expect(identityFromIdToken("not.a.jwt!", CLIENT, now)).toBeNull();
    expect(identityFromIdToken(undefined, CLIENT, now)).toBeNull();
  });
});
