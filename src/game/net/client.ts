// Browser side of the multiplayer connection: one WebSocket to /ws with reconnects, clock sync,
// and per-player snapshot buffers that the renderer samples every frame.
import { Emitter } from "../core/events";
import { ClockSync, SnapshotBuffer } from "./interp";
import {
  PROTOCOL_VERSION, packState, type BattleRow, type ClientMsg, type Handoff, type RaceResult, type RoomInfo, type RoomListing, type RoomOptions,
  type RoomMode, type RtcData, type ServerMsg, type StateTuple, type WeaponKind, type MissileEnd,
} from "./protocol";
import type { WorldId } from "../geo/worlds";
import { paintKey, type AircraftId, type PaintMod, type SkinId } from "../aircraft/catalog";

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
  /** The room we asked for is on the other map. */
  world: { code: string; world: WorldId };
  /** The socket could not be opened at all (not signed in, server down). */
  refused: void;
  // crews
  crewreq: { from: number; flyer: number; gunner: number };
  crew: { owner: number; flyer: number; gunner: number; hs: Handoff | null };
  // combat
  shots: { jet: number; ts: number };
  hit: { target: number; by: number; dmg: number; hp: number; kind: WeaponKind };
  kill: { victim: number; by: number | null; kind: WeaponKind };
  launch: { id: number; by: number; target: number };
  mdone: { id: number; x: number; y: number; z: number; hit: boolean; why: MissileEnd };
  flare: { jet: number };
  wave: { wave: number; waves: number; count: number };
  bstat: { wave: number; waves: number; bandits: number; next: number | null; board: BattleRow[]; teamKills: [number, number] | null };
  battle: { results: BattleRow[]; mode: RoomMode; victory: boolean; waves: number; winner: number | null; teamKills: [number, number] | null };
  // voice
  ptt: { slot: number; on: boolean };
  rtc: { from: number; d: RtcData };
}

export interface RemoteState {
  slot: number;
  buffer: SnapshotBuffer;
  /** Server's race step and rank for this player. */
  k: number;
  rank: number;
  /** Jet health (battles). */
  hp: number;
  lastSeen: number;
}

/** A server-simulated entity: AI bandit or missile. */
export interface EntityState {
  id: number;
  kind: number;
  buffer: SnapshotBuffer;
  hp: number;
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
  /** Jets' states, by owner slot. Our own entry is kept too (server rank, and the view from the back seat). */
  readonly players = new Map<number, RemoteState>();
  /** Bandits and missiles, by id. */
  readonly entities = new Map<number, EntityState>();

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
  /** Our aircraft and paint, re-sent on every (re)connect. */
  private plane: { aircraft: AircraftId; skin: SkinId; mod?: PaintMod } | null = null;

  /** world: the map this page has loaded; rooms on the other one are out of reach. */
  constructor(private readonly world: WorldId = "classic", url?: string) {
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
  quick(mode: RoomMode): void { this.send({ t: "quick", mode, world: this.world }); }
  create(mode: RoomMode, o: RoomOptions): void { this.send({ t: "create", mode, world: this.world, ...o }); }
  list(): void { this.send({ t: "list", world: this.world }); }
  join(code: string): void { this.send({ t: "join", code, world: this.world }); }
  leave(): void {
    this.rejoin = null;
    this.send({ t: "leave" });
    this.setRoom(null);
  }
  ready(ready: boolean): void { this.send({ t: "ready", ready }); }
  start(): void { this.send({ t: "start" }); }
  rematch(): void { this.send({ t: "rematch" }); }
  chat(text: string): void { this.send({ t: "chat", text }); }
  // crews and formation
  board(owner: number): void { this.send({ t: "board", owner }); }
  unboard(): void { this.send({ t: "unboard" }); }
  kickCrew(): void { this.send({ t: "kickcrew" }); }
  roles(flyer: number, gunner: number, hs: Handoff | null = null): void { this.send({ t: "roles", flyer, gunner, hs }); }
  form(leader: number | null): void { this.send({ t: "form", leader }); }
  // weapons
  gun(): void { this.send({ t: "gun", ts: Math.round(this.serverNow()) }); }
  lock(target: number | null): void { this.send({ t: "lock", target }); }
  fire(target: number): void { this.send({ t: "fire", target }); }
  flare(): void { this.send({ t: "flare" }); }
  /** Pick our aircraft and paint (sent now if connected, and again on every reconnect). */
  setPlane(aircraft: AircraftId, skin: SkinId, mod?: PaintMod): void {
    if (this.plane?.aircraft === aircraft && this.plane && paintKey(this.plane.skin, this.plane.mod) === paintKey(skin, mod)) return;
    this.plane = mod ? { aircraft, skin, mod } : { aircraft, skin };
    this.send({ t: "plane", ...this.plane });
  }
  // voice
  voice(on: boolean): void { this.send({ t: "voice", on }); }
  ptt(on: boolean): void { this.send({ t: "ptt", on }); }
  rtc(to: number, d: RtcData): void { this.send({ t: "rtc", to, d }); }

  /** This player's record in the room. */
  get meInfo() {
    return this.room?.players.find((p) => p.slot === this.slot) ?? null;
  }

  /** Owner slot of the jet we're in (ours, or the one whose back seat we're in). */
  get jetSlot(): number {
    const me = this.meInfo;
    return me ? me.crewOf ?? me.slot : -1;
  }

  /** The owner record of the jet we're in. */
  get jetInfo() {
    const s = this.jetSlot;
    return this.room?.players.find((p) => p.slot === s) ?? null;
  }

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
    if (changedRoom) { this.players.clear(); this.entities.clear(); }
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
      if (this.plane) this.send({ t: "plane", ...this.plane });
      if (this.rejoin) this.join(this.rejoin);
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
            r = { slot, buffer: new SnapshotBuffer(), k: 0, rank: 0, hp: 100, lastSeen: now };
            this.players.set(slot, r);
          }
          r.k = e[12];
          r.rank = e[13];
          r.hp = e[14] ?? 100;
          r.lastSeen = now;
          // our own jet too: the back seat renders it from here
          r.buffer.push(m.ts - e[1], e.slice(2, 12) as StateTuple);
        }
        for (const e of m.e ?? []) {
          let r = this.entities.get(e[0]);
          if (!r) {
            r = { id: e[0], kind: e[1], buffer: new SnapshotBuffer(), hp: 0, lastSeen: now };
            this.entities.set(e[0], r);
          }
          r.hp = e[12];
          r.lastSeen = now;
          r.buffer.push(m.ts, e.slice(2, 12) as StateTuple);
        }
        // forget entities the server stopped sending
        for (const [id, r] of this.entities) if (now - r.lastSeen > 1500) this.entities.delete(id);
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
      case "world":
        this.events.emit("world", { code: m.code, world: m.world });
        break;
      case "chat":
        this.events.emit("chat", m);
        break;
      case "error":
        this.events.emit("error", m.message);
        break;
      case "crewreq": case "crew": case "shots": case "hit": case "kill": case "launch": case "mdone": case "flare":
      case "wave": case "bstat": case "battle": case "ptt": case "rtc": {
        const { t, ...rest } = m;
        (this.events.emit as (k: string, v: unknown) => void)(t, rest);
        break;
      }
    }
  }
}
