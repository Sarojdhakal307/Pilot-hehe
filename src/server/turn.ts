// ICE servers for voice chat (WebRTC). With a TURN server (coturn, `use-auth-secret`), each player
// gets short-lived credentials: username "<expiry>:<id>", password base64(HMAC-SHA1(secret, username)).
import { createHmac } from "node:crypto";

export interface IceServer {
  urls: string[];
  username?: string;
  credential?: string;
}

/** Credentials live this long; a call that outlasts them keeps its existing relay allocation. */
export const TURN_TTL_S = 12 * 3600;

const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export function turnConfigured(): boolean {
  return !!process.env.TURN_SECRET && list(process.env.TURN_URLS).length > 0;
}

export function iceServers(id: string, nowMs = Date.now()): IceServer[] {
  const turn = list(process.env.TURN_URLS);
  // our own TURN host also answers STUN; without one, a public STUN server finds the direct route
  const stun = list(process.env.STUN_URLS);
  const servers: IceServer[] = [];
  if (stun.length) servers.push({ urls: stun });
  else if (turn.length) servers.push({ urls: turn.filter((u) => u.startsWith("turn:")).map((u) => u.replace(/^turn:/, "stun:").replace(/\?.*$/, "")).slice(0, 1) });
  else servers.push({ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] });
  const secret = process.env.TURN_SECRET;
  if (secret && turn.length) {
    const username = `${Math.floor(nowMs / 1000) + TURN_TTL_S}:${id.replace(/:/g, "")}`;
    const credential = createHmac("sha1", secret).update(username).digest("base64");
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}
