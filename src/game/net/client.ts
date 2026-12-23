// Browser side of the multiplayer connection: one WebSocket to /ws with reconnects, clock sync,
// and per-player snapshot buffers that the renderer samples every frame.
import { Emitter } from "../core/events";
import { ClockSync, SnapshotBuffer } from "./interp";
import {
  PROTOCOL_VERSION, packState, type ClientMsg, type RaceResult, type RoomInfo, type RoomListing, type ServerMsg, type StateTuple,
} from "./protocol";

export type NetStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";

export interface NetEvents {
  status: NetStatus;
  welcome: { userId: string; name: string; color: number; guest: boolean };
  room: RoomInfo | null;
  list: RoomListing[];
  gate: { slot: number; k: number; timeMs: number };
  fin: { slot: number; place: number; timeMs: number };
  results: { results: RaceResult[]; course: string; laps: number };
  chat: { slot: number; name: string; text: string; at: number };
  error: string;
  /** The server closed our session (kicked by another tab, room gone). */
  left: string;
  /** The socket could not be opened at all (not signed in, server down). */
  refused: void;
}

export interface RemoteState {
  slot: number;
  buffer: SnapshotBuffer;
  /** Server's race step and rank for this player. */
  k: number;
  rank: number;
  lastSeen: number;
}

export class NetClient {
  readonly events = new Emitter<NetEvents>();
  readonly clock = new ClockSync();
  status: NetStatus = "idle";
  me: NetEvents["welcome"] | null = null;
  room: RoomInfo | null = null;
  /** Our slot in the current room (-1 when not in a room). */
  slot = -1;
  /** Other players' states, by slot. Our own entry is kept too (for our server-side rank). */
  readonly players = new Map<number, RemoteState>();

  private ws: WebSocket | null = null;
  private url: string;
  private wantOpen = false;
  private retries = 0;
  private retryTimer: number | null = null;
  private pingTimer: number | null = null;
  private pings = 0;
  private opened = false;
  /** Room to rejoin after a reconnect. */
  private rejoin: string | null = null;

  constructor(url?: string) {
    const loc = typeof location !== "undefined" ? location : null;
    this.url = url ?? (loc ? `${loc.protocol === "https:" ? "wss" : "ws"}://${loc.host}/ws` : "");
  }

  /** Server time now, in ms. */
  serverNow(): number {
    return this.clock.serverNow(performance.now());
  }

  get connected(): boolean {
    return this.status === "open";
  }

  connect(anonName?: string): void {
    this.wantOpen = true;
    if (anonName) {
      const u = new URL(this.url);
      u.searchParams.set("name", anonName);
      this.url = u.toString();
    }
    if (this.ws) return;
    this.open();
  }

  disconnect(): void {
    this.wantOpen = false;
    this.rejoin = null;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.stopPings();
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.close(1000, "bye");
    }
    this.setRoom(null);
    this.setStatus("closed");
  }

  send(m: ClientMsg): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(m));
    return true;
  }

  /** Own state, stamped with our estimate of server time. */
  sendState(d: StateTuple): void {
    if (this.slot < 0) return;
    this.send({ t: "st", ts: Math.round(this.serverNow()), d: packState(d) });
  }

  // rooms
  quick(mode: "race" | "free"): void { this.send({ t: "quick", mode }); }
  list(): void { this.send({ t: "list" }); }
  join(code: string): void { this.send({ t: "join", code }); }
  leave(): void {
    this.rejoin = null;
    this.send({ t: "leave" });
    this.setRoom(null);
  }
  ready(ready: boolean): void { this.send({ t: "ready", ready }); }
  start(): void { this.send({ t: "start" }); }
  rematch(): void { this.send({ t: "rematch" }); }
  chat(text: string): void { this.send({ t: "chat", text }); }

  get isHost(): boolean {
    return !!this.room && this.room.hostSlot === this.slot;
  }

  // ------------------------------------------------------------ internals

  private setStatus(s: NetStatus): void {
    if (this.status === s) return;
    this.status = s;
    this.events.emit("status", s);
  }

  private setRoom(room: RoomInfo | null, you = -1): void {
    const changedRoom = room?.code !== this.room?.code;
    this.room = room;
    this.slot = room ? you : -1;
    if (changedRoom) this.players.clear();
    if (room) {
      // drop buffers of players who left
      const live = new Set(room.players.map((p) => p.slot));
      for (const slot of this.players.keys()) if (!live.has(slot)) this.players.delete(slot);
      this.rejoin = room.code;
    }
    this.events.emit("room", room);
  }

  private open(): void {
    if (!this.url) return;
    this.setStatus(this.retries ? "reconnecting" : "connecting");
    this.opened = false;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.opened = true;
      this.retries = 0;
      this.setStatus("open");
      this.startPings();
      if (this.rejoin) this.send({ t: "join", code: this.rejoin });
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let m: ServerMsg;
      try { m = JSON.parse(e.data) as ServerMsg; } catch { return; }
      this.onMessage(m);
    };
    ws.onclose = (e) => {
      this.ws = null;
      this.stopPings();
      if (!this.opened) {
        // refused at the handshake (401/403/429) or server unreachable
        this.events.emit("refused", undefined);
      }
      if (e.code === 4000) {
        // the server ended this session on purpose (e.g. another tab took over): don't fight it
        this.wantOpen = false;
        this.rejoin = null;
        this.setRoom(null);
        this.setStatus("closed");
        return;
      }
      if (!this.wantOpen) { this.setStatus("closed"); return; }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.retries++;
    if (this.retries > 8) {
      this.wantOpen = false;
      this.setRoom(null);
      this.setStatus("closed");
      return;
    }
    this.setStatus("reconnecting");
    const delay = Math.min(8000, 400 * 2 ** (this.retries - 1)) * (0.75 + Math.random() * 0.5);
    this.retryTimer = window.setTimeout(() => { this.retryTimer = null; if (this.wantOpen) this.open(); }, delay);
  }

  private startPings(): void {
    this.pings = 0;
    const ping = () => {
      this.send({ t: "ping", c: performance.now() });
      this.pings++;
      // fast at first to sync the clock, then every few seconds to track drift
      this.pingTimer = window.setTimeout(ping, this.pings < 6 ? 250 : 4000);
    };
    ping();
  }

  private stopPings(): void {
    if (this.pingTimer !== null) clearTimeout(this.pingTimer);
    this.pingTimer = null;
  }

  private onMessage(m: ServerMsg): void {
    switch (m.t) {
      case "welcome":
        if (m.v !== PROTOCOL_VERSION) {
          this.events.emit("error", "The game was updated. Reload the page to play online.");
          this.disconnect();
          return;
        }
        this.me = m.you;
        this.events.emit("welcome", m.you);
        break;
      case "pong":
        this.clock.add(m.c, m.s, performance.now());
        break;
      case "list":
        this.events.emit("list", m.rooms);
        break;
      case "room":
        this.setRoom(m.room, m.you);
        break;
      case "left":
        this.rejoin = null;
        this.setRoom(null);
        if (m.reason !== "left") this.events.emit("left", m.reason);
        break;
      case "snap": {
        const now = performance.now();
        for (const e of m.p) {
          const slot = e[0];
          let r = this.players.get(slot);
          if (!r) {
            r = { slot, buffer: new SnapshotBuffer(), k: 0, rank: 0, lastSeen: now };
            this.players.set(slot, r);
          }
          r.k = e[12];
          r.rank = e[13];
          r.lastSeen = now;
          if (slot !== this.slot) r.buffer.push(m.ts - e[1], e.slice(2, 12) as StateTuple);
        }
        break;
      }
      case "gate":
        this.events.emit("gate", m);
        break;
      case "fin":
        this.events.emit("fin", m);
        break;
      case "results":
        this.events.emit("results", m);
        break;
      case "chat":
        this.events.emit("chat", m);
        break;
      case "error":
        this.events.emit("error", m.message);
        break;
    }
  }
}
