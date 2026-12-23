// Game rooms: lobby, countdown, authoritative race progress, results. Transport-agnostic: the
// WebSocket layer (ws.ts) feeds parsed messages in and supplies a `send` per connection, which keeps
// all of this unit-testable with fake connections and a fake clock.
import {
  MAX_PLAYERS, PLAYER_COLORS, ROOM_CODE_ALPHABET, SNAPSHOT_HZ, FLAG_RESPAWN, FLAG_CRASHED, packState,
  type ClientMsg, type PlayerInfo, type RaceResult, type RoomInfo, type RoomListing, type RoomMode, type RoomPhase,
  type ServerMsg, type SnapEntry, type StateTuple,
} from "../../game/net/protocol";
import { COURSES, RaceTracker, clampLaps, gateIndexFor, respawnPoint, type BuiltCourse, type CourseId } from "../../game/race/courses";
import type { StartLocation } from "../../game/types";

export const COUNTDOWN_MS = 5000;
/** After the first finisher, the others get this long to finish. */
export const FINISH_GRACE_MS = 45_000;
const MAX_SPEED = 900; // m/s, well above anything the flight model can reach
const RESULTS_IDLE_MS = 10 * 60_000;

export interface ConnUser {
  userId: string;
  name: string;
  color: number;
  guest: boolean;
  /** False for ephemeral players when the server has no database. */
  persistent: boolean;
}

export interface Conn {
  readonly id: number;
  readonly user: ConnUser;
  send(m: ServerMsg): void;
  close(reason: string): void;
  ping: number;
  room: Room | null;
  /** Token buckets for message rate limits. */
  budget: { state: number; other: number; chat: number; at: number };
}

export interface RoomDeps {
  now(): number;
  course(id: CourseId, laps: number): BuiltCourse;
  /** Persist finished online races (optional: no database means no persistence). */
  saveRace?(course: CourseId, laps: number, code: string, startedAt: number, rows: Array<{ userId: string; timeMs: number | null; place: number | null; gates: number }>): Promise<void>;
  bests?(userIds: string[], course: CourseId, laps: number): Promise<Map<string, number>>;
  log?(msg: string): void;
}

interface Player {
  slot: number;
  conn: Conn;
  ready: boolean;
  spectating: boolean;
  color: number;
  state: StateTuple | null;
  stateTs: number;
  prev: { x: number; y: number; z: number; t: number } | null;
  tracker: RaceTracker | null;
  finishMs: number | null;
  place: number | null;
  rank: number;
  racing: boolean;
}

export class Room {
  phase: RoomPhase;
  hostSlot = 0;
  players = new Map<number, Player>();
  startAt: number | null = null;
  endsAt: number | null = null;
  built: BuiltCourse | null = null;
  finishCount = 0;
  lastActivity: number;
  results: RaceResult[] | null = null;
  private finishing = false;

  constructor(
    readonly code: string,
    readonly mode: RoomMode,
    public course: CourseId,
    public laps: number,
    public start: StartLocation,
    public isPublic: boolean,
    private deps: RoomDeps,
  ) {
    this.phase = mode === "free" ? "free" : "lobby";
    this.lastActivity = deps.now();
  }

  get size(): number {
    return this.players.size;
  }

  info(): RoomInfo {
    return {
      code: this.code, mode: this.mode, course: this.course, laps: this.laps, start: this.start, isPublic: this.isPublic,
      phase: this.phase, hostSlot: this.hostSlot, startAt: this.startAt, endsAt: this.endsAt,
      players: [...this.players.values()].sort((a, b) => a.slot - b.slot).map((p): PlayerInfo => ({
        slot: p.slot, userId: p.conn.user.userId, name: p.conn.user.name, color: p.color, guest: p.conn.user.guest,
        ready: p.ready, host: p.slot === this.hostSlot, spectating: p.spectating, ping: Math.round(p.conn.ping),
      })),
    };
  }

  listing(): RoomListing {
    const host = this.players.get(this.hostSlot);
    return { code: this.code, mode: this.mode, course: this.course, phase: this.phase, players: this.size, host: host?.conn.user.name ?? "" };
  }

  broadcast(m: ServerMsg): void {
    for (const p of this.players.values()) p.conn.send(m);
  }

  private sendInfo(): void {
    const room = this.info();
    for (const p of this.players.values()) p.conn.send({ t: "room", room, you: p.slot });
  }

  add(conn: Conn): Player | string {
    if (this.size >= MAX_PLAYERS) return "That room is full.";
    let slot = 0;
    while (this.players.has(slot)) slot++;
    // keep the player's own colour unless someone in the room already flies it
    const used = new Set([...this.players.values()].map((p) => p.color));
    const color = used.has(conn.user.color) ? PLAYER_COLORS.find((c) => !used.has(c)) ?? conn.user.color : conn.user.color;
    const spectating = this.phase === "countdown" || this.phase === "racing";
    const p: Player = {
      slot, conn, ready: false, spectating, color, state: null, stateTs: 0, prev: null, tracker: null,
      finishMs: null, place: null, rank: 0, racing: false,
    };
    this.players.set(slot, p);
    if (this.size === 1) this.hostSlot = slot;
    conn.room = this;
    this.lastActivity = this.deps.now();
    this.sendInfo();
    // a late joiner still sees who has finished so far
    if (spectating) for (const q of this.players.values()) if (q.finishMs !== null) conn.send({ t: "fin", slot: q.slot, place: q.place!, timeMs: q.finishMs });
    if (this.phase === "results" && this.results) conn.send({ t: "results", results: this.results, course: this.course, laps: this.laps });
    return p;
  }

  remove(conn: Conn): void {
    const p = [...this.players.values()].find((x) => x.conn === conn);
    if (!p) return;
    this.players.delete(p.slot);
    conn.room = null;
    if (!this.size) return;
    if (p.slot === this.hostSlot) {
      // hand the room to whoever joined earliest
      this.hostSlot = Math.min(...this.players.keys());
    }
    this.sendInfo();
    if (this.phase === "racing") this.checkRaceOver();
    if (this.phase === "countdown" && ![...this.players.values()].some((x) => x.racing)) this.toLobby();
  }

  player(conn: Conn): Player | undefined {
    for (const p of this.players.values()) if (p.conn === conn) return p;
    return undefined;
  }

  // ------------------------------------------------------------ lobby

  setReady(conn: Conn, ready: boolean): void {
    const p = this.player(conn);
    if (!p || this.phase !== "lobby") return;
    p.ready = ready;
    this.sendInfo();
  }

  configure(conn: Conn, course: CourseId, laps: number, start: StartLocation, isPublic: boolean): string | null {
    const p = this.player(conn);
    if (!p || p.slot !== this.hostSlot) return "Only the host can change the room.";
    if (this.mode === "race" && this.phase !== "lobby" && this.phase !== "results") return "Wait until the race is over.";
    this.course = course;
    this.laps = clampLaps(COURSES[course], laps);
    this.start = start;
    this.isPublic = isPublic;
    // a new course invalidates readiness
    for (const q of this.players.values()) q.ready = false;
    this.sendInfo();
    return null;
  }

  startRace(conn: Conn): string | null {
    const p = this.player(conn);
    if (this.mode !== "race") return "This room is for free flight.";
    if (!p || p.slot !== this.hostSlot) return "Only the host can start the race.";
    if (this.phase !== "lobby") return "The race has already started.";
    const others = [...this.players.values()].filter((x) => x.slot !== this.hostSlot);
    if (others.some((x) => !x.ready)) return "Waiting for everyone to be ready.";
    const now = this.deps.now();
    this.built = this.deps.course(this.course, this.laps);
    this.phase = "countdown";
    this.startAt = now + COUNTDOWN_MS;
    // generous cap: 40% of the speed of sound on the racing line, plus a minute
    this.endsAt = this.startAt + Math.round((this.built.length / 130 + 60) * 1000);
    this.finishCount = 0;
    this.results = null;
    this.finishing = false;
    for (const q of this.players.values()) {
      q.spectating = false;
      q.racing = true;
      q.tracker = new RaceTracker(this.built);
      q.finishMs = null;
      q.place = null;
      q.prev = null;
      q.rank = 0;
    }
    this.sendInfo();
    this.deps.log?.(`room ${this.code}: race on ${this.course} x${this.laps} with ${this.size}`);
    return null;
  }

  rematch(conn: Conn): string | null {
    const p = this.player(conn);
    if (!p || p.slot !== this.hostSlot) return "Only the host can start a rematch.";
    if (this.phase !== "results") return null;
    this.toLobby();
    return null;
  }

  private toLobby(): void {
    this.phase = "lobby";
    this.startAt = null;
    this.endsAt = null;
    this.results = null;
    for (const q of this.players.values()) {
      q.ready = false;
      q.spectating = false;
      q.racing = false;
      q.tracker = null;
      q.finishMs = null;
      q.place = null;
    }
    this.sendInfo();
  }

  // ------------------------------------------------------------ flight state

  state(conn: Conn, ts: number, d: StateTuple): void {
    const p = this.player(conn);
    if (!p) return;
    const now = this.deps.now();
    // the client stamps states with its estimate of server time; trust it only within a small window
    let t = Math.min(now + 50, Math.max(now - 1000, ts));
    if (t <= p.stateTs) t = p.stateTs + 1;
    p.state = packState(d);
    p.stateTs = t;
    this.lastActivity = now;
    if (this.phase !== "racing" || !p.racing || !p.tracker || p.finishMs !== null || !this.startAt) {
      p.prev = { x: d[0], y: d[1], z: d[2], t };
      return;
    }
    const prev = p.prev;
    p.prev = { x: d[0], y: d[1], z: d[2], t };
    if (!prev || t < this.startAt || d[9] & FLAG_CRASHED) return;
    const dist = Math.hypot(d[0] - prev.x, d[1] - prev.y, d[2] - prev.z);
    const dt = Math.max(1, t - prev.t) / 1000;
    if (d[9] & FLAG_RESPAWN) {
      // a respawn teleports to just past the last gate cleared; anywhere else is ignored
      const r = respawnPoint(p.tracker.course, p.tracker.k);
      if (Math.hypot(d[0] - r.x, d[2] - r.z) > 2500) this.deps.log?.(`room ${this.code}: odd respawn from ${conn.user.name}`);
      return;
    }
    if (dist > MAX_SPEED * dt + 150) return; // teleport or lag spike: no gate credit for this segment
    const before = p.tracker.k;
    const passed = p.tracker.advance(prev.x, prev.y, prev.z, prev.t, d[0], d[1], d[2], t);
    for (let i = 0; i < passed; i++) {
      const k = before + i + 1;
      const timeMs = Math.round(p.tracker.passTimes[k - 1] - this.startAt);
      this.broadcast({ t: "gate", slot: p.slot, k, timeMs });
    }
    if (p.tracker.finished && p.finishMs === null) {
      p.finishMs = Math.max(0, Math.round(p.tracker.passTimes[p.tracker.passTimes.length - 1] - this.startAt));
      p.place = ++this.finishCount;
      this.broadcast({ t: "fin", slot: p.slot, place: p.place, timeMs: p.finishMs });
      if (p.place === 1 && this.endsAt) this.endsAt = Math.min(this.endsAt, now + FINISH_GRACE_MS);
      this.checkRaceOver();
    }
  }

  // ------------------------------------------------------------ ticking

  tick(): void {
    const now = this.deps.now();
    if (this.phase === "countdown" && this.startAt && now >= this.startAt) {
      this.phase = "racing";
      this.sendInfo();
    }
    if (this.phase === "racing" && this.endsAt && now >= this.endsAt) void this.finishRace();
    if (this.phase === "racing") this.rank();
    this.snapshot(now);
  }

  private rank(): void {
    const racers = [...this.players.values()].filter((p) => p.racing && p.tracker);
    const dNext = (p: Player) => {
      if (!p.state || !p.tracker || p.tracker.finished) return 0;
      const g = p.tracker.course.gates[gateIndexFor(p.tracker.course, p.tracker.k)];
      return Math.hypot(p.state[0] - g.x, p.state[1] - g.y, p.state[2] - g.z);
    };
    racers.sort((a, b) => {
      if (a.finishMs !== null || b.finishMs !== null) return (a.finishMs ?? Infinity) - (b.finishMs ?? Infinity);
      return b.tracker!.k - a.tracker!.k || dNext(a) - dNext(b);
    });
    racers.forEach((p, i) => (p.rank = i + 1));
  }

  private snapshot(now: number): void {
    if (!this.size) return;
    const p: SnapEntry[] = [];
    for (const q of this.players.values()) {
      if (!q.state) continue;
      p.push([q.slot, Math.max(0, Math.round(now - q.stateTs)), ...q.state, q.tracker?.k ?? 0, q.racing ? q.rank : 0]);
    }
    if (p.length) this.broadcast({ t: "snap", ts: now, p });
  }

  private checkRaceOver(): void {
    const racers = [...this.players.values()].filter((p) => p.racing);
    if (racers.every((p) => p.finishMs !== null)) void this.finishRace();
  }

  private async finishRace(): Promise<void> {
    if (this.finishing || this.phase !== "racing") return;
    this.finishing = true;
    this.rank();
    const racers = [...this.players.values()].filter((p) => p.racing && p.tracker);
    const startedAt = this.startAt ?? this.deps.now();
    const course = this.course, laps = this.laps;
    const persistent = racers.filter((p) => p.conn.user.persistent);
    let bests = new Map<string, number>();
    try {
      if (this.deps.bests && persistent.length) bests = await this.deps.bests(persistent.map((p) => p.conn.user.userId), course, laps);
    } catch (e) {
      this.deps.log?.(`room ${this.code}: could not read bests: ${(e as Error).message}`);
    }
    const results: RaceResult[] = racers
      .sort((a, b) => a.rank - b.rank)
      .map((p) => {
        const prev = bests.get(p.conn.user.userId);
        return {
          slot: p.slot, userId: p.conn.user.userId, name: p.conn.user.name, color: p.color, place: p.place, timeMs: p.finishMs,
          gates: p.tracker!.k, best: p.finishMs !== null && p.conn.user.persistent && (prev === undefined || p.finishMs < prev),
        };
      });
    this.results = results;
    this.phase = "results";
    this.startAt = null;
    this.endsAt = null;
    for (const p of this.players.values()) p.racing = false;
    this.broadcast({ t: "results", results, course, laps });
    this.sendInfo();
    if (this.deps.saveRace && persistent.length) {
      const rows = persistent.map((p) => ({ userId: p.conn.user.userId, timeMs: p.finishMs, place: p.place, gates: p.tracker!.k }));
      this.deps.saveRace(course, laps, this.code, startedAt, rows).catch((e: Error) => this.deps.log?.(`room ${this.code}: save failed: ${e.message}`));
    }
  }

  get idleExpired(): boolean {
    return this.phase === "results" && this.deps.now() - this.lastActivity > RESULTS_IDLE_MS;
  }
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private byUser = new Map<string, Conn>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private deps: RoomDeps) {}

  startTicking(): void {
    this.timer ??= setInterval(() => this.tick(), 1000 / SNAPSHOT_HZ);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(): void {
    for (const [code, room] of this.rooms) {
      if (!room.size || room.idleExpired) {
        for (const p of room.players.values()) p.conn.close("Room closed");
        this.rooms.delete(code);
        continue;
      }
      room.tick();
    }
  }

  connect(conn: Conn): void {
    // one live connection per user: a second tab takes over
    const old = this.byUser.get(conn.user.userId);
    if (old && old !== conn) {
      this.disconnect(old);
      old.send({ t: "left", reason: "You joined from another tab or device." });
      old.close("replaced");
    }
    this.byUser.set(conn.user.userId, conn);
    conn.send({ t: "welcome", v: 1, you: { userId: conn.user.userId, name: conn.user.name, color: conn.user.color, guest: conn.user.guest }, now: this.deps.now() });
  }

  disconnect(conn: Conn): void {
    conn.room?.remove(conn);
    if (this.byUser.get(conn.user.userId) === conn) this.byUser.delete(conn.user.userId);
  }

  get playerCount(): number {
    return this.byUser.size;
  }

  private newCode(): string {
    for (let i = 0; i < 1000; i++) {
      let c = "";
      for (let j = 0; j < 4; j++) c += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(c)) return c;
    }
    throw new Error("no free room codes");
  }

  private create(mode: RoomMode, course: CourseId, laps: number, start: StartLocation, isPublic: boolean): Room {
    const room = new Room(this.newCode(), mode, course, clampLaps(COURSES[course], laps), start, isPublic, this.deps);
    this.rooms.set(room.code, room);
    return room;
  }

  private join(conn: Conn, room: Room): void {
    if (conn.room === room) return;
    conn.room?.remove(conn);
    const r = room.add(conn);
    if (typeof r === "string") conn.send({ t: "error", message: r });
  }

  /** Per-connection token buckets: states up to 30/s, other messages 10/s, chat 1/s (burst 4). */
  private allow(conn: Conn, kind: "state" | "other" | "chat"): boolean {
    const b = conn.budget, now = this.deps.now();
    const dt = Math.max(0, now - b.at) / 1000;
    b.at = now;
    b.state = Math.min(40, b.state + dt * 30);
    b.other = Math.min(20, b.other + dt * 10);
    b.chat = Math.min(4, b.chat + dt * 1);
    if (b[kind] < 1) return false;
    b[kind] -= 1;
    return true;
  }

  handle(conn: Conn, m: ClientMsg): void {
    if (!this.allow(conn, m.t === "st" ? "state" : m.t === "chat" ? "chat" : "other")) {
      if (m.t === "chat") conn.send({ t: "error", message: "You're sending messages too fast." });
      return;
    }
    const room = conn.room;
    const err = (message: string | null) => { if (message) conn.send({ t: "error", message }); };
    switch (m.t) {
      case "ping":
        conn.send({ t: "pong", c: m.c, s: this.deps.now() });
        break;
      case "list":
        conn.send({
          t: "list",
          rooms: [...this.rooms.values()].filter((r) => r.isPublic && r.size > 0 && r.size < MAX_PLAYERS).map((r) => r.listing()).slice(0, 30),
        });
        break;
      case "quick": {
        const open = [...this.rooms.values()]
          .filter((r) => r.isPublic && r.mode === m.mode && r.size < MAX_PLAYERS && (r.phase === "lobby" || r.phase === "free"))
          .sort((a, b) => b.size - a.size)[0];
        if (open) this.join(conn, open);
        else {
          const courses: CourseId[] = ["phewa", "valley", "kaligandaki"];
          const course = courses[Math.floor(Math.random() * courses.length)];
          this.join(conn, this.create(m.mode, course, COURSES[course].defaultLaps, "pokhara-air", true));
        }
        break;
      }
      case "create":
        this.join(conn, this.create(m.mode, m.course, m.laps, m.start, m.isPublic));
        break;
      case "join": {
        const r = this.rooms.get(m.code);
        if (!r) err("No room with that code. Check it and try again.");
        else this.join(conn, r);
        break;
      }
      case "leave":
        if (room) {
          room.remove(conn);
          conn.send({ t: "left", reason: "left" });
        }
        break;
      case "ready":
        room?.setReady(conn, m.ready);
        break;
      case "config":
        if (room) err(room.configure(conn, m.course, m.laps, m.start, m.isPublic));
        break;
      case "start":
        if (room) err(room.startRace(conn));
        break;
      case "rematch":
        if (room) err(room.rematch(conn));
        break;
      case "st":
        room?.state(conn, m.ts, m.d);
        break;
      case "chat": {
        const p = room?.player(conn);
        if (room && p) room.broadcast({ t: "chat", slot: p.slot, name: conn.user.name, text: m.text, at: this.deps.now() });
        break;
      }
    }
  }
}
