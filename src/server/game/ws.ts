// WebSocket transport for the game server, mounted on the app's HTTP server at /ws.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { randomBytes } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { MAX_MESSAGE_BYTES, cleanName, parseClientMsg, PLAYER_COLORS, type ServerMsg } from "../../game/net/protocol";
import { RoomManager, freshBudget, type Conn, type ConnUser } from "./rooms";
import { loadServerTerrain, serverCourse } from "./terrain";
import { SESSION_COOKIE, readCookie, userForToken } from "../auth";
import { dbConfigured, dbReady } from "../db";
import { personalBests, saveOnlineRace } from "../results";
import { creditBattle, creditRace, pilotBriefs } from "../progress";
import { allow } from "../ratelimit";

export const WS_PATH = "/ws";

export interface GameServer {
  manager: RoomManager;
  /** Returns true when the upgrade request was for the game socket and has been taken. */
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean;
  close(): Promise<void>;
}

const log = (msg: string) => console.log(`[game] ${msg}`);

/** The player's address: behind our own reverse proxy (TRUST_PROXY=true) every socket comes from the proxy. */
function socketIp(req: IncomingMessage): string {
  if (process.env.TRUST_PROXY === "true") {
    const fwd = req.headers["x-forwarded-for"];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "?";
}

export function createGameServer(): GameServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES, perMessageDeflate: false });
  const manager = new RoomManager({
    now: () => Date.now(),
    course: serverCourse,
    ground: () => loadServerTerrain(),
    saveRace: async (...args) => { if (await dbReady()) await saveOnlineRace(...args); },
    bests: async (...args) => ((await dbReady()) ? personalBests(...args) : new Map()),
    creditRace: async (...args) => ((await dbReady()) ? creditRace(...args) : new Map()),
    creditBattle: async (...args) => ((await dbReady()) ? creditBattle(...args) : new Map()),
    log,
  });
  manager.startTicking();
  // the admin live view (a Next.js route in another module graph) reads rooms from here
  (globalThis as { [k: symbol]: unknown })[Symbol.for("himaljet.rooms")] = manager;
  let nextId = 1;

  async function identify(req: IncomingMessage): Promise<ConnUser | null> {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (dbConfigured() && (await dbReady())) {
      const user = await userForToken(token);
      if (!user) return null;
      const brief = (await pilotBriefs([user.id]).catch(() => new Map<string, { level: number; title: string }>())).get(user.id);
      return { userId: user.id, name: user.name, color: user.color, guest: user.guest, persistent: true, level: brief?.level ?? 1, title: brief?.title };
    }
    // no database: ephemeral guests named in the query string (local/LAN play without Postgres)
    const url = new URL(req.url ?? "/", "http://x");
    const name = cleanName(url.searchParams.get("name"));
    if (!name) return null;
    return { userId: `anon-${randomBytes(6).toString("hex")}`, name, color: PLAYER_COLORS[nextId % PLAYER_COLORS.length], guest: true, persistent: false };
  }

  function sameOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    if (!origin) return false;
    try {
      return new URL(origin).host === req.headers.host;
    } catch {
      return false;
    }
  }

  const reject = (socket: Duplex, code: number, text: string) => {
    socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };

  function accept(ws: WebSocket, user: ConnUser): void {
    let alive = true, pingSent = 0;
    // drop frames for clients that can't keep up rather than buffering without bound
    const sendRaw = (s: string) => {
      if (ws.readyState === ws.OPEN && ws.bufferedAmount < 512 * 1024) ws.send(s);
    };
    const conn: Conn = {
      id: nextId++,
      user,
      ping: 0,
      room: null,
      budget: freshBudget(Date.now()),
      send: (m: ServerMsg) => sendRaw(JSON.stringify(m)),
      sendRaw,
      close(reason: string) {
        if (ws.readyState === ws.OPEN) ws.close(4000, reason.slice(0, 100));
      },
    };
    manager.connect(conn);
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const msg = parseClientMsg(data.toString());
      if (msg) manager.handle(conn, msg);
    });
    // protocol-level heartbeat: detects dead connections and measures round-trip time
    ws.on("pong", () => {
      alive = true;
      if (pingSent) conn.ping = conn.ping ? conn.ping * 0.7 + (Date.now() - pingSent) * 0.3 : Date.now() - pingSent;
    });
    const hb = setInterval(() => {
      if (!alive) { ws.terminate(); return; }
      alive = false;
      pingSent = Date.now();
      ws.ping();
    }, 5000);
    ws.on("close", () => {
      clearInterval(hb);
      manager.disconnect(conn);
    });
    ws.on("error", () => ws.terminate());
  }

  return {
    manager,
    handleUpgrade(req, socket, head) {
      const url = new URL(req.url ?? "/", "http://x");
      if (url.pathname !== WS_PATH) return false;
      if (!sameOrigin(req)) { reject(socket, 403, "Forbidden"); return true; }
      (async () => {
        if (!(await allow("ws-connect", 20, 0.5, socketIp(req)))) { reject(socket, 429, "Too Many Requests"); return; }
        const user = await identify(req);
        if (!user) { reject(socket, 401, "Unauthorized"); return; }
        wss.handleUpgrade(req, socket, head, (ws) => accept(ws, user));
      })().catch((e: Error) => {
        console.error("[game] upgrade failed:", e.message);
        reject(socket, 500, "Internal Server Error");
      });
      return true;
    },
    async close() {
      manager.stop();
      for (const ws of wss.clients) ws.close(1001, "Server restarting");
      await new Promise<void>((r) => wss.close(() => r()));
    },
  };
}
