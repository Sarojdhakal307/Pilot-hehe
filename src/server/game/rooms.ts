// Game rooms: lobby, countdown, authoritative race progress and battles, crews (two players in one
// jet), formation links, voice signalling relay, results. Transport-agnostic: the WebSocket layer
// (ws.ts) feeds parsed messages in and supplies a `send` per connection, which keeps all of this
// unit-testable with fake connections and a fake clock.
import {
  MAX_PLAYERS, PLAYER_COLORS, ROOM_CODE_ALPHABET, SNAPSHOT_HZ, FLAG_RESPAWN, FLAG_CRASHED, PROTOCOL_VERSION, packState, crewAllowed, isBattleMode,
  type ClientMsg, type Handoff, type PlayerInfo, type RaceResult, type RoomInfo, type RoomListing, type RoomMode, type RoomPhase,
  type RtcData, type ServerMsg, type SnapEntry, type StateTuple, type BattleRow, type RoomOptions, DEFAULT_MISSILES, CLASSIC_LIMIT,
} from "../../game/net/protocol";
import type { AircraftId, PaintMod, SkinId } from "../../game/aircraft/catalog";
import type { Difficulty } from "../../game/combat/campaign";
import { COURSES, RaceTracker, clampLaps, gateIndexFor, respawnPoint, type BuiltCourse, type CourseId } from "../../game/race/courses";
import type { Start } from "../../game/types";
import { classicStart, startOn } from "../../game/world/starts";
import type { WorldId } from "../../game/geo/worlds";
import type { Ground } from "../../game/terrain/surface";
import { Battle } from "./battle";
import { levelFor } from "../../game/progression/levels";
import { paintUnlocked, titleUnlocked } from "../../game/progression/cosmetics";

export const COUNTDOWN_MS = 5000;
/** After the first finisher, the others get this long to finish. */
export const FINISH_GRACE_MS = 45_000;
const MAX_SPEED = 900; // m/s, well above anything the flight model can reach
const RESULTS_IDLE_MS = 10 * 60_000;
/** Formation positions: wing slots behind a leader (1 right, 2 left, 3 far right, 4 far left). */
const MAX_WINGMEN = 4;

export interface ConnUser {
  userId: string;
  name: string;
  color: number;
  guest: boolean;
  /** False for ephemeral players when the server has no database. */
  persistent: boolean;
  /** Verified pilot level (online play the server refereed) and shown title. 0 / absent = none. */
  level?: number;
  title?: string;
}

export interface Budget { state: number; other: number; chat: number; weapon: number; rtc: number; at: number }

export interface Conn {
  readonly id: number;
  readonly user: ConnUser;
  send(m: ServerMsg): void;
  /** Sends an already-serialised message (broadcasts serialise once for the whole room). */
  sendRaw?(s: string): void;
  close(reason: string): void;
  ping: number;
  room: Room | null;
  /** Token buckets for message rate limits. */
  budget: Budget;
  /** Aircraft type and paint scheme (sent by the client; the fighter in grey until then). */
  plane?: { aircraft: AircraftId; skin: SkinId; mod?: PaintMod };
}

export function freshBudget(now: number): Budget {
  return { state: 40, other: 20, chat: 4, weapon: 30, rtc: 60, at: now };
}

export interface RoomDeps {
  now(): number;
  course(id: CourseId, laps: number): BuiltCourse;
  /** Terrain for battles (AI flight, missiles). */
  ground?(): Ground;
  /** Persist finished online races (optional: no database means no persistence). */
  saveRace?(course: CourseId, laps: number, code: string, startedAt: number, rows: Array<{ userId: string; timeMs: number | null; place: number | null; gates: number }>): Promise<void>;
  bests?(userIds: string[], course: CourseId, laps: number): Promise<Map<string, number>>;
  /** Credit verified XP for a refereed race or battle; resolves to each pilot's new total XP. */
  creditRace?(rows: Array<{ userId: string; timeMs: number | null; place: number | null; gates: number }>, racers: number): Promise<Map<string, number>>;
  creditBattle?(mode: "combat" | "dogfight", difficulty: Difficulty, rows: Array<{ userId: string; kills: number; won: boolean }>): Promise<Map<string, number>>;
  log?(msg: string): void;
}

/** The paint other players see: an earned paint needs the verified level, else Himal grey. */
export function shownPlane(user: ConnUser, plane: { aircraft: AircraftId; skin: SkinId; mod?: PaintMod }): { aircraft: AircraftId; skin: SkinId; mod?: PaintMod } {
  return paintUnlocked(plane.skin, user.level ?? 0) ? plane : { aircraft: plane.aircraft, skin: "himal" };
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
  // crew: a player is either a jet owner (crewOf null) or aboard someone else's jet
  crewOf: number | null;
  seat2: number | null;
  flyer: number;
  gunner: number;
  /** A role change waiting for the other crew member's agreement. */
  pendingRoles: { from: number; flyer: number; gunner: number } | null;
  formWith: number | null;
  formPos: number;
  formSince: number;
  voice: boolean;
  /** Team dogfight team (jet owners; crew members fly for their pilot's team). */
  team: number;
}

/** Handoff built from a stored state (when the pilot can't send one: left, disconnected). */
function handoffFrom(d: StateTuple | null, sideStep = 0): Handoff | null {
  if (!d) return null;
  const x = d[3], y = d[4], z = d[5], w = d[6];
  // forward (-Z) and right (+X) of the jet
  const fx = -2 * (x * z + w * y), fy = -2 * (y * z - w * x), fz = -(1 - 2 * (x * x + y * y));
  const rx = 1 - 2 * (y * y + z * z), rz = 2 * (x * z - w * y);
  const sp = d[7];
  return [d[0] + rx * sideStep, d[1] + (sideStep ? 15 : 0), d[2] + rz * sideStep, x, y, z, w, fx * sp, fy * sp, fz * sp, d[8], d[9] & 2 ? 1 : 0];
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
  battle: Battle | null = null;
  battleResults: { results: BattleRow[]; victory: boolean; waves: number; winner: number | null; teamKills: [number, number] | null } | null = null;
  private finishing = false;
  private lastStat = 0;

  constructor(
    readonly code: string,
    readonly mode: RoomMode,
    public course: CourseId,
    public laps: number,
    public start: Start,
    public isPublic: boolean,
    private deps: RoomDeps,
    public difficulty: Difficulty = "pilot",
    public teams = false,
    public missiles = DEFAULT_MISSILES,
    readonly world: WorldId = "classic",
  ) {
    this.phase = mode === "free" ? "free" : "lobby";
    this.lastActivity = deps.now();
    this.createdAt = this.lastActivity;
  }

  /** When the room opened (ms, for the admin live view). */
  readonly createdAt: number;

  get size(): number {
    return this.players.size;
  }

  /** The aircraft a player flies here: the mountain plane belongs to the real world only. */
  private planeOf(p: Player | undefined): AircraftId {
    const a = p?.conn.plane?.aircraft ?? "fighter";
    return a === "stol" && this.world !== "real" ? "fighter" : a;
  }

  info(): RoomInfo {
    return {
      code: this.code, world: this.world, mode: this.mode, course: this.course, laps: this.laps, start: this.start, isPublic: this.isPublic,
      difficulty: this.difficulty, teams: this.teamPlay, missiles: this.missiles, phase: this.phase, hostSlot: this.hostSlot, startAt: this.startAt, endsAt: this.endsAt,
      players: [...this.players.values()].sort((a, b) => a.slot - b.slot).map((p): PlayerInfo => ({
        slot: p.slot, userId: p.conn.user.userId, name: p.conn.user.name, color: p.color, guest: p.conn.user.guest,
        ready: p.ready, host: p.slot === this.hostSlot, spectating: p.spectating, ping: Math.round(p.conn.ping),
        crewOf: p.crewOf, seat2: p.seat2, flyer: p.flyer, gunner: p.gunner, formWith: p.formWith, formPos: p.formPos, voice: p.voice,
        team: this.teamPlay ? this.teamOf(p.crewOf ?? p.slot) : -1,
        aircraft: this.planeOf(p), skin: p.conn.plane?.skin ?? "himal",
        ...(p.conn.plane?.mod ? { mod: p.conn.plane.mod } : {}),
        ...(p.conn.user.level ? { level: p.conn.user.level } : {}),
        ...(p.conn.user.title && titleUnlocked(p.conn.user.title, p.conn.user.level ?? 0) ? { title: p.conn.user.title } : {}),
      })),
    };
  }

  listing(): RoomListing {
    const host = this.players.get(this.hostSlot);
    return {
      code: this.code, world: this.world, mode: this.mode, course: this.course, start: this.start, difficulty: this.difficulty, teams: this.teamPlay,
      phase: this.phase, players: this.size, host: host?.conn.user.name ?? "",
    };
  }

  /** Teams are only played in dogfights. */
  get teamPlay(): boolean {
    return this.mode === "dogfight" && this.teams;
  }

  /** The team of a jet owner (0 if unknown). */
  teamOf(owner: number): number {
    return this.players.get(owner)?.team ?? 0;
  }

  /** The team with fewer jets (ties go to team 0). */
  private smallerTeam(except?: number): number {
    const n = [0, 0];
    for (const q of this.players.values()) if (q.crewOf === null && q.slot !== except) n[q.team]++;
    return n[1] < n[0] ? 1 : 0;
  }

  /** Spread jets evenly over both teams (when teams are switched on). */
  private balanceTeams(): void {
    let i = 0;
    for (const q of [...this.players.values()].sort((a, b) => a.slot - b.slot)) if (q.crewOf === null) q.team = i++ % 2;
  }

  setTeam(conn: Conn, team: number): string | null {
    const p = this.player(conn);
    if (!p || !this.teamPlay) return "This room doesn't play in teams.";
    if (this.phase !== "lobby" && this.phase !== "results") return "Wait until this round is over.";
    if (p.crewOf !== null) return "You fly for your pilot's team.";
    p.team = team;
    p.ready = false;
    this.sendInfo();
    return null;
  }

  broadcast(m: ServerMsg): void {
    let raw: string | null = null;
    for (const p of this.players.values()) {
      const c = p.conn;
      if (c.sendRaw) c.sendRaw((raw ??= JSON.stringify(m)));
      else c.send(m);
    }
  }

  sendInfo(): void {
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
    const spectating = this.mode === "race" && (this.phase === "countdown" || this.phase === "racing");
    const p: Player = {
      slot, conn, ready: false, spectating, color, state: null, stateTs: 0, prev: null, tracker: null,
      finishMs: null, place: null, rank: 0, racing: false,
      crewOf: null, seat2: null, flyer: slot, gunner: slot, pendingRoles: null, formWith: null, formPos: 0, formSince: 0, voice: false,
      team: this.smallerTeam(),
    };
    this.players.set(slot, p);
    if (this.size === 1) this.hostSlot = slot;
    conn.room = this;
    this.lastActivity = this.deps.now();
    this.syncBattle();
    this.sendInfo();
    // a late joiner still sees who has finished so far
    if (spectating) for (const q of this.players.values()) if (q.finishMs !== null) conn.send({ t: "fin", slot: q.slot, place: q.place!, timeMs: q.finishMs });
    if (this.phase === "results" && this.results) conn.send({ t: "results", results: this.results, course: this.course, laps: this.laps });
    if (this.phase === "results" && this.battleResults) conn.send({ t: "battle", mode: this.mode, ...this.battleResults });
    return p;
  }

  remove(conn: Conn): void {
    const p = this.player(conn);
    if (!p) return;
    // crews: whoever stays keeps flying from where the jet is
    if (p.crewOf !== null) this.leaveSeat(p, false);
    if (p.seat2 !== null) {
      const mate = this.players.get(p.seat2);
      if (mate) {
        mate.crewOf = null;
        mate.flyer = mate.slot;
        mate.gunner = mate.slot;
        mate.state = p.state;
        mate.stateTs = p.stateTs;
        mate.conn.send({ t: "crew", owner: mate.slot, flyer: mate.slot, gunner: mate.slot, hs: handoffFrom(p.state) });
      }
      p.seat2 = null;
    }
    this.clearFollowers(p.slot);
    this.players.delete(p.slot);
    conn.room = null;
    if (!this.size) return;
    if (p.slot === this.hostSlot) {
      // hand the room to whoever joined earliest
      this.hostSlot = Math.min(...this.players.keys());
    }
    this.syncBattle();
    this.sendInfo();
    if (this.phase === "racing") this.checkRaceOver();
    if (this.phase === "countdown" && this.mode === "race" && ![...this.players.values()].some((x) => x.racing)) this.toLobby();
  }

  player(conn: Conn): Player | undefined {
    for (const p of this.players.values()) if (p.conn === conn) return p;
    return undefined;
  }

  /** The owner record of the jet this player is in. */
  private jetOf(p: Player): Player | undefined {
    return p.crewOf === null ? p : this.players.get(p.crewOf);
  }

  /** Jets (owners) with everyone aboard, for the battle. */
  private jetList(): Array<{ owner: number; crew: number[] }> {
    const out: Array<{ owner: number; crew: number[] }> = [];
    for (const p of this.players.values()) if (p.crewOf === null) out.push({ owner: p.slot, crew: p.seat2 !== null ? [p.slot, p.seat2] : [p.slot] });
    return out;
  }

  private syncBattle(): void {
    this.battle?.setJets(this.jetList());
  }

  // ------------------------------------------------------------ lobby

  setReady(conn: Conn, ready: boolean): void {
    const p = this.player(conn);
    if (!p || this.phase !== "lobby") return;
    p.ready = ready;
    this.sendInfo();
  }

  configure(conn: Conn, o: RoomOptions): string | null {
    const p = this.player(conn);
    if (!p || p.slot !== this.hostSlot) return "Only the host can change the room.";
    if (this.mode !== "free" && this.phase !== "lobby" && this.phase !== "results") return "Wait until this round is over.";
    this.course = o.course;
    this.laps = clampLaps(COURSES[o.course], o.laps);
    this.start = startOn(this.world, o.start);
    this.isPublic = o.isPublic;
    this.difficulty = o.difficulty;
    this.missiles = o.missiles;
    if (o.teams && !this.teams) { this.teams = true; this.balanceTeams(); }
    else this.teams = o.teams;
    // a new course invalidates readiness
    for (const q of this.players.values()) q.ready = false;
    this.sendInfo();
    return null;
  }

  startRace(conn: Conn): string | null {
    const p = this.player(conn);
    if (this.mode === "free") return "This room is for free flight.";
    if (!p || p.slot !== this.hostSlot) return "Only the host can start.";
    if (this.phase !== "lobby") return "It has already started.";
    const others = [...this.players.values()].filter((x) => x.slot !== this.hostSlot);
    if (others.some((x) => !x.ready)) return "Waiting for everyone to be ready.";
    const now = this.deps.now();
    if (isBattleMode(this.mode)) {
      const ground = this.deps.ground?.();
      if (!ground) return "Battles aren't available on this server.";
      this.startAt = now + COUNTDOWN_MS;
      this.phase = "countdown";
      this.results = null;
      this.battleResults = null;
      this.battle = new Battle({
        now: this.deps.now, ground, start: classicStart(this.start), mode: this.mode as "combat" | "dogfight", difficulty: this.difficulty,
        teamOf: this.teamPlay ? (owner) => this.teamOf(owner) : undefined,
        missiles: this.missiles, planeOf: (owner) => this.planeOf(this.players.get(owner)),
        send: (m) => this.broadcast(m), log: this.deps.log && ((s) => this.deps.log!(`room ${this.code}: ${s}`)),
      }, this.startAt);
      this.endsAt = this.battle.endsAt;
      this.syncBattle();
      for (const q of this.players.values()) { q.spectating = false; q.formWith = null; q.formPos = 0; }
      this.sendInfo();
      this.deps.log?.(`room ${this.code}: ${this.mode} at ${this.start} with ${this.size}`);
      return null;
    }
    this.startAt = now + COUNTDOWN_MS;
    this.phase = "countdown";
    this.finishCount = 0;
    this.results = null;
    this.finishing = false;
    this.built = this.deps.course(this.course, this.laps);
    // generous cap: 40% of the speed of sound on the racing line, plus a minute
    this.endsAt = this.startAt + Math.round((this.built.length / 130 + 60) * 1000);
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
    this.battle = null;
    this.battleResults = null;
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

  // ------------------------------------------------------------ crews

  /** Take the second seat of `ownerSlot`'s jet. */
  board(conn: Conn, ownerSlot: number): string | null {
    const p = this.player(conn);
    if (!p) return null;
    if (!crewAllowed(this.mode)) return "Races are flown solo.";
    if (isBattleMode(this.mode) && this.phase !== "lobby" && this.phase !== "results") return "Pick crews in the lobby, between battles.";
    const owner = this.players.get(ownerSlot);
    if (!owner || owner === p) return "That jet isn't available.";
    if (owner.crewOf !== null) return `${owner.conn.user.name} is already aboard another jet.`;
    if (owner.seat2 !== null && owner.seat2 !== p.slot) return `${owner.conn.user.name}'s back seat is taken.`;
    if (p.seat2 !== null) return "Someone is in your back seat. They need to leave it first.";
    if (p.crewOf === ownerSlot) return null;
    if (p.crewOf !== null) this.leaveSeat(p, false);
    this.clearFollowers(p.slot);
    p.formWith = null;
    p.formPos = 0;
    p.crewOf = ownerSlot;
    p.state = null;
    owner.seat2 = p.slot;
    owner.pendingRoles = null;
    // the owner keeps the stick; the newcomer works the weapons and radio
    owner.flyer = owner.slot;
    owner.gunner = p.slot;
    this.syncBattle();
    this.sendInfo();
    for (const s of [owner.slot, p.slot]) this.players.get(s)?.conn.send({ t: "crew", owner: owner.slot, flyer: owner.flyer, gunner: owner.gunner, hs: null });
    return null;
  }

  /** Leave a back seat (or be removed from it). In free flight the leaver gets their own jet alongside. */
  leaveSeat(p: Player, sendInfo = true): void {
    const owner = p.crewOf !== null ? this.players.get(p.crewOf) : undefined;
    p.crewOf = null;
    p.flyer = p.slot;
    p.gunner = p.slot;
    p.pendingRoles = null;
    if (!owner) return;
    const wasFlying = owner.flyer === p.slot;
    owner.seat2 = null;
    owner.pendingRoles = null;
    owner.flyer = owner.slot;
    owner.gunner = owner.slot;
    // the owner takes the controls back from where the jet is now
    owner.conn.send({ t: "crew", owner: owner.slot, flyer: owner.slot, gunner: owner.slot, hs: wasFlying ? handoffFrom(owner.state) : null });
    // the leaver gets a jet of their own 60 m off the right wing (free flight), or respawns (battles)
    p.state = null;
    if (this.players.has(p.slot)) p.conn.send({ t: "crew", owner: p.slot, flyer: p.slot, gunner: p.slot, hs: this.mode === "free" ? handoffFrom(owner.state, 60) : null });
    if (sendInfo) {
      this.syncBattle();
      this.sendInfo();
    }
  }

  unboard(conn: Conn): void {
    const p = this.player(conn);
    if (!p || p.crewOf === null) return;
    if (isBattleMode(this.mode) && this.phase !== "lobby" && this.phase !== "results") {
      conn.send({ t: "error", message: "You can change seats between battles." });
      return;
    }
    this.leaveSeat(p);
  }

  kickCrew(conn: Conn): void {
    const p = this.player(conn);
    if (!p || p.seat2 === null) return;
    const mate = this.players.get(p.seat2);
    if (!mate) return;
    if (isBattleMode(this.mode) && this.phase !== "lobby" && this.phase !== "results") return;
    this.leaveSeat(mate);
    mate.conn.send({ t: "error", message: `${p.conn.user.name} asked you to leave the back seat.` });
  }

  /**
   * Role changes inside a crew. Giving a role away takes effect at once; taking one from the other
   * crew member is a request they must accept (by sending the same roles back).
   */
  roles(conn: Conn, flyer: number, gunner: number, hs: Handoff | null): void {
    const p = this.player(conn);
    const jet = p && this.jetOf(p);
    if (!p || !jet || jet.seat2 === null) return;
    const crew = [jet.slot, jet.seat2];
    if (!crew.includes(flyer) || !crew.includes(gunner)) return;
    if (flyer === jet.flyer && gunner === jet.gunner) { jet.pendingRoles = null; return; }
    const takes = (flyer !== jet.flyer && jet.flyer !== p.slot) || (gunner !== jet.gunner && jet.gunner !== p.slot);
    const other = crew.find((s) => s !== p.slot)!;
    const pending = jet.pendingRoles;
    const accepting = !!pending && pending.from === other && pending.flyer === flyer && pending.gunner === gunner;
    if (takes && !accepting) {
      jet.pendingRoles = { from: p.slot, flyer, gunner };
      this.players.get(other)?.conn.send({ t: "crewreq", from: p.slot, flyer, gunner });
      return;
    }
    const newFlyer = flyer !== jet.flyer;
    // the handoff comes from the jet's current pilot; otherwise use the last known state
    const handoff = newFlyer ? (jet.flyer === p.slot && hs ? hs : handoffFrom(jet.state)) : null;
    jet.flyer = flyer;
    jet.gunner = gunner;
    jet.pendingRoles = null;
    // the new pilot's first states must not be mistaken for a teleport
    jet.prev = null;
    for (const s of crew) this.players.get(s)?.conn.send({ t: "crew", owner: jet.slot, flyer, gunner, hs: handoff });
    this.sendInfo();
  }

  // ------------------------------------------------------------ formation

  /** The jet's pilot links up with (or leaves) another jet's formation. */
  form(conn: Conn, leader: number | null): string | null {
    const p = this.player(conn);
    const jet = p && this.jetOf(p);
    if (!p || !jet || jet.flyer !== p.slot) return null;
    if (leader === null) {
      if (jet.formWith === null) return null;
      const was = jet.formWith;
      jet.formWith = null;
      jet.formPos = 0;
      this.renumber(was);
      this.sendInfo();
      return null;
    }
    const lead = this.players.get(leader);
    if (!lead || lead.crewOf !== null || lead === jet) return "Pick another jet to formate on.";
    // no loops: walk up the leader chain
    for (let q: Player | undefined = lead, n = 0; q && n < MAX_PLAYERS; q = q.formWith !== null ? this.players.get(q.formWith) : undefined, n++) {
      if (q === jet) return "That jet is already flying on your wing.";
    }
    if (jet.formWith === leader) return null;
    const wingmen = [...this.players.values()].filter((q) => q.formWith === leader && q !== jet).length;
    if (wingmen >= MAX_WINGMEN) return `${lead.conn.user.name}'s formation is full.`;
    const was = jet.formWith;
    jet.formWith = leader;
    jet.formSince = this.deps.now();
    if (was !== null) this.renumber(was);
    this.renumber(leader);
    this.sendInfo();
    return null;
  }

  /** Wing positions in join order: 1 right, 2 left, 3 far right, 4 far left. */
  private renumber(leader: number): void {
    [...this.players.values()]
      .filter((q) => q.formWith === leader)
      .sort((a, b) => a.formSince - b.formSince)
      .forEach((q, i) => (q.formPos = i + 1));
  }

  private clearFollowers(leader: number): void {
    for (const q of this.players.values()) if (q.formWith === leader) { q.formWith = null; q.formPos = 0; }
  }

  // ------------------------------------------------------------ voice

  setVoice(conn: Conn, on: boolean): void {
    const p = this.player(conn);
    if (!p || p.voice === on) return;
    p.voice = on;
    this.sendInfo();
  }

  ptt(conn: Conn, on: boolean): void {
    const p = this.player(conn);
    if (!p || !p.voice) return;
    for (const q of this.players.values()) if (q !== p && q.voice) q.conn.send({ t: "ptt", slot: p.slot, on });
  }

  /** WebRTC signalling: only between two voice-enabled players in this room. */
  rtc(conn: Conn, to: number, d: RtcData): void {
    const p = this.player(conn);
    const q = this.players.get(to);
    if (!p || !q || q === p || !p.voice || !q.voice) return;
    q.conn.send({ t: "rtc", from: p.slot, d });
  }

  // ------------------------------------------------------------ flight state

  state(conn: Conn, ts: number, d: StateTuple): void {
    const me = this.player(conn);
    const p = me && this.jetOf(me);
    // only the jet's current pilot reports its state
    if (!me || !p || p.flyer !== me.slot) return;
    if (this.world === "classic" && (Math.abs(d[0]) > CLASSIC_LIMIT || Math.abs(d[2]) > CLASSIC_LIMIT)) return;
    const now = this.deps.now();
    // the client stamps states with its estimate of server time; trust it only within a small window
    let t = Math.min(now + 50, Math.max(now - 1000, ts));
    if (t <= p.stateTs) t = p.stateTs + 1;
    p.state = packState(d);
    p.stateTs = t;
    this.lastActivity = now;
    if (this.battle && (this.phase === "battle" || this.phase === "countdown")) this.battle.jetState(p.slot, t, p.state);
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

  /** Weapons are worked by the jet's weapons officer (the pilot, when flying solo). */
  weapon(conn: Conn, m: Extract<ClientMsg, { t: "gun" | "lock" | "fire" | "flare" }>): void {
    const me = this.player(conn);
    const jet = me && this.jetOf(me);
    const b = this.battle;
    if (!me || !jet || !b || this.phase !== "battle") return;
    // either seat can dispense flares
    if (m.t === "flare") { b.flare(jet.slot); return; }
    if (jet.gunner !== me.slot) return;
    if (m.t === "gun") b.gun(jet.slot, m.ts);
    else if (m.t === "lock") b.lock(jet.slot, m.target);
    else b.fire(jet.slot, m.target);
  }

  // ------------------------------------------------------------ ticking

  tick(): void {
    const now = this.deps.now();
    if (this.phase === "countdown" && this.startAt && now >= this.startAt) {
      this.phase = this.battle ? "battle" : "racing";
      this.sendInfo();
    }
    if (this.phase === "racing" && this.endsAt && now >= this.endsAt) void this.finishRace();
    if (this.phase === "racing") this.rank();
    if (this.phase === "battle" && this.battle) {
      this.battle.tick();
      if (now - this.lastStat >= 1000) {
        this.lastStat = now;
        this.broadcast({
          t: "bstat", wave: this.battle.wave, waves: this.battle.waves, bandits: this.battle.banditsAlive, next: this.battle.nextWaveAt, board: this.battleRows(),
          teamKills: this.teamPlay ? [...this.battle.teamKills] : null,
        });
      }
      if (this.battle.finished) this.finishBattle();
    }
    this.snapshot(now);
  }

  private battleRows(): BattleRow[] {
    const ps = [...this.players.values()].map((p) => ({ slot: p.slot, name: p.conn.user.name, color: p.color, jet: p.crewOf ?? p.slot }));
    return this.battle ? this.battle.rows(ps) : [];
  }

  private finishBattle(): void {
    const b = this.battle;
    if (!b || this.phase !== "battle") return;
    const results = this.battleRows();
    const teamKills: [number, number] | null = this.teamPlay ? [...b.teamKills] : null;
    this.battleResults = { results, victory: b.victory, waves: b.wave, winner: b.winner, teamKills };
    this.phase = "results";
    this.startAt = null;
    this.endsAt = null;
    for (const q of this.players.values()) { q.formWith = null; q.formPos = 0; }
    this.broadcast({ t: "battle", results, mode: this.mode, victory: b.victory, waves: b.wave, winner: b.winner, teamKills });
    this.sendInfo();
    this.creditBattle(results, b.victory, b.winner, teamKills);
    this.deps.log?.(`room ${this.code}: ${this.mode} over (${b.victory ? "won" : "ended"}, wave ${b.wave})`);
  }

  /** Verified XP for everyone signed in who flew the battle. */
  private creditBattle(results: BattleRow[], victory: boolean, winner: number | null, teamKills: [number, number] | null): void {
    if (!this.deps.creditBattle) return;
    const mode = this.mode as "combat" | "dogfight";
    const top = results[0];
    const rows: Array<{ userId: string; kills: number; won: boolean }> = [];
    for (const r of results) {
      const p = this.players.get(r.slot);
      if (!p || !p.conn.user.persistent) continue;
      const won = mode === "combat" ? victory
        : teamKills ? winner !== null && r.team === winner
        : !!top && top.score > 0 && (top.slot === r.slot || top.jet === r.jet);
      rows.push({ userId: p.conn.user.userId, kills: r.kills, won });
    }
    if (rows.length) this.applyCredit(this.deps.creditBattle(mode, this.difficulty, rows));
  }

  private applyCredit(done: Promise<Map<string, number>>): void {
    done.then((xp) => {
      let changed = false;
      for (const p of this.players.values()) {
        const total = xp.get(p.conn.user.userId);
        if (total === undefined) continue;
        const level = levelFor(total).level;
        if (level !== p.conn.user.level) { p.conn.user.level = level; changed = true; }
      }
      if (changed) this.sendInfo();
    }).catch((e: Error) => this.deps.log?.(`room ${this.code}: credit failed: ${e.message}`));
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
      if (!q.state || q.crewOf !== null) continue;
      p.push([q.slot, Math.max(0, Math.round(now - q.stateTs)), ...q.state, q.tracker?.k ?? 0, q.racing ? q.rank : 0, this.battle ? this.battle.hpOf(q.slot) : 100]);
    }
    const e = this.battle && (this.phase === "battle" || this.phase === "countdown") ? this.battle.entities(now) : [];
    if (p.length || e.length) this.broadcast({ t: "snap", ts: now, p, e });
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
      if (this.deps.creditRace) this.applyCredit(this.deps.creditRace(rows, racers.length));
    }
  }

  get idleExpired(): boolean {
    return this.phase === "results" && this.deps.now() - this.lastActivity > RESULTS_IDLE_MS;
  }
}

type BudgetKind = "state" | "other" | "chat" | "weapon" | "rtc";
const BUCKETS: Record<BudgetKind, { cap: number; rate: number }> = {
  state: { cap: 40, rate: 30 },
  other: { cap: 20, rate: 10 },
  chat: { cap: 4, rate: 1 },
  weapon: { cap: 30, rate: 20 },
  rtc: { cap: 60, rate: 30 },
};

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
    conn.send({ t: "welcome", v: PROTOCOL_VERSION, you: { userId: conn.user.userId, name: conn.user.name, color: conn.user.color, guest: conn.user.guest }, now: this.deps.now() });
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

  private create(mode: RoomMode, o: RoomOptions, world: WorldId): Room {
    const room = new Room(this.newCode(), mode, o.course, clampLaps(COURSES[o.course], o.laps), startOn(world, o.start), o.isPublic, this.deps, o.difficulty, o.teams, o.missiles, world);
    this.rooms.set(room.code, room);
    return room;
  }

  private join(conn: Conn, room: Room): void {
    if (conn.room === room) return;
    conn.room?.remove(conn);
    const r = room.add(conn);
    if (typeof r === "string") conn.send({ t: "error", message: r });
  }

  /** Per-connection token buckets (see BUCKETS). */
  private allow(conn: Conn, kind: BudgetKind): boolean {
    const b = conn.budget, now = this.deps.now();
    const dt = Math.max(0, now - b.at) / 1000;
    b.at = now;
    for (const k of Object.keys(BUCKETS) as BudgetKind[]) b[k] = Math.min(BUCKETS[k].cap, b[k] + dt * BUCKETS[k].rate);
    if (b[kind] < 1) return false;
    b[kind] -= 1;
    return true;
  }

  private kindOf(m: ClientMsg): BudgetKind {
    switch (m.t) {
      case "st": return "state";
      case "chat": return "chat";
      case "gun": case "lock": case "fire": case "flare": return "weapon";
      case "rtc": case "ptt": return "rtc";
      default: return "other";
    }
  }

  handle(conn: Conn, m: ClientMsg): void {
    if (!this.allow(conn, this.kindOf(m))) {
      if (m.t === "chat") conn.send({ t: "error", message: "You're sending messages too fast." });
      return;
    }
    const room = conn.room;
    const err = (message: string | null) => { if (message) conn.send({ t: "error", message }); };
    const world: WorldId = "world" in m && m.world ? m.world : "classic";
    // races, battles and their anti-cheat are built on the classic map
    if (world === "real" && (m.t === "quick" || m.t === "create") && m.mode !== "free") { err("Real Nepal is for exploring together. Races and battles are in the classic world."); return; }
    switch (m.t) {
      case "ping":
        conn.send({ t: "pong", c: m.c, s: this.deps.now() });
        break;
      case "list":
        conn.send({
          t: "list",
          rooms: [...this.rooms.values()].filter((r) => r.isPublic && r.world === world && r.size > 0 && r.size < MAX_PLAYERS).map((r) => r.listing()).slice(0, 30),
        });
        break;
      case "quick": {
        const open = [...this.rooms.values()]
          .filter((r) => r.isPublic && r.world === world && r.mode === m.mode && r.size < MAX_PLAYERS && (r.phase === "lobby" || r.phase === "free"))
          .sort((a, b) => b.size - a.size)[0];
        if (open) this.join(conn, open);
        else {
          const courses: CourseId[] = ["phewa", "valley", "kaligandaki"];
          const course = courses[Math.floor(Math.random() * courses.length)];
          // quick dogfights are team games: more fun with a few players than everyone for themselves
          this.join(conn, this.create(m.mode, {
            course, laps: COURSES[course].defaultLaps, start: world === "real" ? "kathmandu" : "pokhara-air", isPublic: true, difficulty: "pilot", teams: m.mode === "dogfight", missiles: DEFAULT_MISSILES,
          }, world));
        }
        break;
      }
      case "create":
        this.join(conn, this.create(m.mode, m, world));
        break;
      case "join": {
        const r = this.rooms.get(m.code);
        if (!r) err("No room with that code. Check it and try again.");
        else if (r.world !== world && m.world) conn.send({ t: "world", code: r.code, world: r.world });
        else if (r.world !== world) err("That room is on the other map. Reload the page and try again.");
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
        if (room) err(room.configure(conn, m));
        break;
      case "team":
        if (room) err(room.setTeam(conn, m.team));
        break;
      case "plane":
        // the parser has already validated the ids and clamped the overrides
        conn.plane = shownPlane(conn.user, m.mod ? { aircraft: m.aircraft, skin: m.skin, mod: m.mod } : { aircraft: m.aircraft, skin: m.skin });
        if (conn.plane.skin !== m.skin) err("Other pilots see Himal grey: earned paints need that level from online play.");
        room?.sendInfo();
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
      case "board":
        if (room) err(room.board(conn, m.owner));
        break;
      case "unboard":
        room?.unboard(conn);
        break;
      case "kickcrew":
        room?.kickCrew(conn);
        break;
      case "roles":
        room?.roles(conn, m.flyer, m.gunner, m.hs);
        break;
      case "form":
        if (room) err(room.form(conn, m.leader));
        break;
      case "gun": case "lock": case "fire": case "flare":
        room?.weapon(conn, m);
        break;
      case "voice":
        room?.setVoice(conn, m.on);
        break;
      case "ptt":
        room?.ptt(conn, m.on);
        break;
      case "rtc":
        room?.rtc(conn, m.to, m.d);
        break;
    }
  }
}
