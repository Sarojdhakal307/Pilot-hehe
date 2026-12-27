// Accounts and sessions. Passwords use scrypt; session tokens are random and only their SHA-256
// hash is stored, so a database leak does not leak usable sessions.
import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash, type ScryptOptions } from "node:crypto";
import { query, withTx } from "./db";
import { cacheDel, cacheGet, cacheSet } from "./redis";
import { cleanName, isPlayerColor, PLAYER_COLORS } from "../game/net/protocol";

export const SESSION_COOKIE = "hj_session";
export const SESSION_DAYS = 60;

export interface User {
  id: string;
  name: string;
  email: string | null;
  guest: boolean;
  color: number;
}

interface UserRow {
  id: string;
  name: string;
  email: string | null;
  is_guest: boolean;
  color: number;
  password_hash?: string | null;
}

const toUser = (r: UserRow): User => ({ id: r.id, name: r.name, email: r.email, guest: r.is_guest, color: r.color });

// ---------------------------------------------------------------- passwords

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((res, rej) => scryptCb(password, salt, keylen, opts, (err, key) => (err ? rej(err) : res(key))));
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  const salt = Buffer.from(parts[4], "base64url"), expected = Buffer.from(parts[5], "base64url");
  const key = await scrypt(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function validatePassword(v: unknown): string | null {
  return typeof v === "string" && v.length >= 8 && v.length <= 200 ? v : null;
}

export function validateEmail(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const e = v.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

// ---------------------------------------------------------------- sessions

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function createSession(userId: string): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [hashToken(token), userId, expires]);
  // opportunistic cleanup of expired sessions
  if (Math.random() < 0.05) void query("DELETE FROM sessions WHERE expires_at < now()").catch(() => {});
  return { token, expires };
}

/** Cached session lookups: every API call and socket connect resolves the session cookie. */
const SESSION_CACHE_S = 60;
const sessKey = (tokenHash: string) => `sess:${tokenHash}`;

export async function userForToken(token: string | undefined | null): Promise<User | null> {
  if (!token || token.length > 100) return null;
  const th = hashToken(token);
  const hit = await cacheGet<User>(sessKey(th));
  if (hit) return hit;
  const rows = await query<UserRow>(
    `UPDATE users u SET last_seen_at = now()
       FROM sessions s
      WHERE s.token_hash = $1 AND s.user_id = u.id AND s.expires_at > now()
      RETURNING u.id, u.name, u.email, u.is_guest, u.color`,
    [th],
  );
  const user = rows[0] ? toUser(rows[0]) : null;
  // last_seen_at is therefore refreshed at most once a minute per session
  if (user) await cacheSet(sessKey(th), user, SESSION_CACHE_S);
  return user;
}

export async function deleteSession(token: string | undefined | null): Promise<void> {
  if (!token) return;
  await query("DELETE FROM sessions WHERE token_hash = $1", [hashToken(token)]);
  await cacheDel(sessKey(hashToken(token)));
}

/** Drop cached sessions of a user whose name, colour or account type changed. */
async function forgetSessions(userId: string): Promise<void> {
  const rows = await query<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE user_id = $1", [userId]);
  await cacheDel(...rows.map((r) => sessKey(r.token_hash)));
}

/**
 * COOKIE_SECURE=true|false forces the Secure flag; unset ("auto") marks cookies Secure when the request
 * arrived over HTTPS (directly or via a TLS-terminating proxy), so the same image works on http://LAN
 * and behind https. A client faking the header only hardens its own cookie.
 */
export function sessionCookieOptions(expires: Date, https = false) {
  const mode = process.env.COOKIE_SECURE;
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: mode === "true" ? true : mode === "false" ? false : https,
    path: "/",
    expires,
  };
}

/** Minimal Cookie header parser for the WebSocket upgrade request. */
export function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------- users

const randomColor = () => PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];

export async function createGuest(nameIn: unknown): Promise<User> {
  const name = cleanName(nameIn);
  if (!name) throw new AuthError("Pick a name of 2–16 letters or numbers.");
  const rows = await query<UserRow>(
    "INSERT INTO users (name, is_guest, color) VALUES ($1, true, $2) RETURNING id, name, email, is_guest, color",
    [name, randomColor()],
  );
  return toUser(rows[0]);
}

/** Sign up. A guest who signs up keeps their id, so their race history carries over. */
export async function signUp(current: User | null, nameIn: unknown, emailIn: unknown, passwordIn: unknown): Promise<User> {
  const name = cleanName(nameIn), email = validateEmail(emailIn), password = validatePassword(passwordIn);
  if (!name) throw new AuthError("Pick a name of 2–16 letters or numbers.");
  if (!email) throw new AuthError("Enter a valid email address.");
  if (!password) throw new AuthError("Use a password of at least 8 characters.");
  const hash = await hashPassword(password);
  try {
    if (current?.guest) {
      const rows = await query<UserRow>(
        `UPDATE users SET name = $2, email = $3, password_hash = $4, is_guest = false WHERE id = $1 AND is_guest
         RETURNING id, name, email, is_guest, color`,
        [current.id, name, email, hash],
      );
      if (rows[0]) {
        await forgetSessions(current.id);
        return toUser(rows[0]);
      }
    }
    const rows = await query<UserRow>(
      "INSERT INTO users (name, email, password_hash, is_guest, color) VALUES ($1, $2, $3, false, $4) RETURNING id, name, email, is_guest, color",
      [name, email, hash, current?.color ?? randomColor()],
    );
    return toUser(rows[0]);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new AuthError("An account with that email already exists. Log in instead.");
    throw e;
  }
}

export async function logIn(emailIn: unknown, passwordIn: unknown): Promise<User> {
  const email = validateEmail(emailIn);
  const password = typeof passwordIn === "string" ? passwordIn : "";
  const rows = email
    ? await query<UserRow>("SELECT id, name, email, is_guest, color, password_hash FROM users WHERE lower(email) = $1", [email])
    : [];
  const row = rows[0];
  // verify against a dummy hash when the user is unknown, so timing doesn't reveal which emails exist
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) throw new AuthError("Wrong email or password.");
  return toUser(row);
}

/** When a guest logs into an existing account, move the guest's results over and drop the guest. */
export async function mergeGuestInto(guestId: string, userId: string): Promise<void> {
  if (guestId === userId) return;
  await forgetSessions(guestId);
  await withTx(async (c) => {
    const { rows } = await c.query<{ is_guest: boolean }>("SELECT is_guest FROM users WHERE id = $1", [guestId]);
    if (!rows[0]?.is_guest) return;
    await c.query("UPDATE race_results SET user_id = $2 WHERE user_id = $1", [guestId, userId]);
    await c.query("UPDATE scores SET user_id = $2 WHERE user_id = $1", [guestId, userId]);
    // verified progress: add the guest's onto the account's (the account keeps its own title)
    await c.query(
      `INSERT INTO pilot_progress AS p (user_id, xp, races, race_wins, podiums, battles, battle_wins, kills)
       SELECT $2, xp, races, race_wins, podiums, battles, battle_wins, kills FROM pilot_progress WHERE user_id = $1
       ON CONFLICT (user_id) DO UPDATE SET
         xp = least(p.xp + EXCLUDED.xp, 50000000), races = p.races + EXCLUDED.races, race_wins = p.race_wins + EXCLUDED.race_wins,
         podiums = p.podiums + EXCLUDED.podiums, battles = p.battles + EXCLUDED.battles, battle_wins = p.battle_wins + EXCLUDED.battle_wins,
         kills = p.kills + EXCLUDED.kills, updated_at = now()`,
      [guestId, userId],
    );
    await c.query("DELETE FROM users WHERE id = $1", [guestId]);
  });
}

/**
 * Sign in or sign up with Google. In order:
 * - an account already linked to this Google id: sign in to it;
 * - an account with the same email: link it. Google has verified the email but this site never
 *   did, so its password (which anyone could have set) is removed and its other sessions end;
 * - a guest on this device: the guest becomes the account, keeping its id and results;
 * - otherwise a new account, named after the Google profile.
 * Returns the user, and the guest to merge into it when the guest did not become the account.
 */
export async function googleSignIn(current: User | null, id: { sub: string; email: string; name: string | null }): Promise<{ user: User; mergeGuest: string | null }> {
  const guest = current?.guest ? current.id : null;
  const cols = "id, name, email, is_guest, color";
  const linked = await query<UserRow>(`SELECT ${cols} FROM users WHERE google_sub = $1`, [id.sub]);
  if (linked[0]) return { user: toUser(linked[0]), mergeGuest: guest !== linked[0].id ? guest : null };

  const byEmail = await query<UserRow>(`SELECT ${cols} FROM users WHERE lower(email) = $1 AND NOT is_guest`, [id.email]);
  if (byEmail[0]) {
    await forgetSessions(byEmail[0].id);
    await query("DELETE FROM sessions WHERE user_id = $1", [byEmail[0].id]);
    const rows = await query<UserRow>(
      `UPDATE users SET google_sub = $2, password_hash = NULL WHERE id = $1 RETURNING ${cols}`, [byEmail[0].id, id.sub]);
    return { user: toUser(rows[0]), mergeGuest: guest };
  }

  try {
    if (guest) {
      const rows = await query<UserRow>(
        `UPDATE users SET email = $2, google_sub = $3, is_guest = false WHERE id = $1 AND is_guest RETURNING ${cols}`,
        [guest, id.email, id.sub]);
      if (rows[0]) {
        await forgetSessions(guest);
        return { user: toUser(rows[0]), mergeGuest: null };
      }
    }
    const name = cleanName(id.name?.split(/\s+/)[0]) ?? `Pilot${Math.floor(1000 + Math.random() * 9000)}`;
    const rows = await query<UserRow>(
      `INSERT INTO users (name, email, google_sub, is_guest, color) VALUES ($1, $2, $3, false, $4) RETURNING ${cols}`,
      [name, id.email, id.sub, current?.color ?? randomColor()]);
    return { user: toUser(rows[0]), mergeGuest: null };
  } catch (e) {
    // two sign-ins racing for the same Google account or email: the other one won, use it
    if ((e as { code?: string }).code === "23505") {
      const rows = await query<UserRow>(`SELECT ${cols} FROM users WHERE google_sub = $1`, [id.sub]);
      if (rows[0]) return { user: toUser(rows[0]), mergeGuest: guest !== rows[0].id ? guest : null };
    }
    throw e;
  }
}

export async function updateProfile(user: User, nameIn: unknown, colorIn: unknown): Promise<User> {
  const name = nameIn === undefined ? user.name : cleanName(nameIn);
  if (!name) throw new AuthError("Pick a name of 2–16 letters or numbers.");
  const color = colorIn === undefined ? user.color : isPlayerColor(colorIn) ? colorIn : null;
  if (color === null) throw new AuthError("Unknown colour.");
  const rows = await query<UserRow>(
    "UPDATE users SET name = $2, color = $3 WHERE id = $1 RETURNING id, name, email, is_guest, color",
    [user.id, name, color],
  );
  await forgetSessions(user.id);
  return toUser(rows[0]);
}

export class AuthError extends Error {}

// a well-formed hash with the same scrypt cost that matches no password, so unknown-user logins take
// as long as real ones
const DUMMY_HASH = "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$yJ1h1M6rH0B7c9xI8j0Z9X3m7cV2b5n1Q4w6e8r0t2Y";
