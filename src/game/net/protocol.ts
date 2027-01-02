// Wire protocol between the browser and the game server (WebSocket, JSON text frames).
// Shared by both sides. Positions are world metres, times are server epoch milliseconds.
import { COURSE_IDS, type CourseId } from "../race/courses";
import type { StartLocation } from "../types";
import type { WorldId } from "../geo/worlds";
import { isDifficulty, type Difficulty } from "../combat/campaign";
import { isAircraft, isSkin, sanitizeMod, type AircraftId, type PaintMod, type SkinId } from "../aircraft/catalog";

/** v3: 24 paints and paint overrides. v4: earned paints, pilot level and title (older clients would not know them). */
export const PROTOCOL_VERSION = 4;
export const SNAPSHOT_HZ = 20;
export const STATE_HZ = 20;
export const MAX_PLAYERS = 8;
/** WebRTC session descriptions are the largest frames (a few KB). */
export const MAX_MESSAGE_BYTES = 16384;

/** race: gates. free: sightseeing. combat: co-op against AI waves. dogfight: everyone against everyone. */
export type RoomMode = "race" | "free" | "combat" | "dogfight";
export const ROOM_MODES: RoomMode[] = ["race", "free", "combat", "dogfight"];
export type RoomPhase = "lobby" | "countdown" | "racing" | "battle" | "results" | "free";

/** Own-jet state sent at STATE_HZ: x y z qx qy qz qw speed throttle flags */
export type StateTuple = [number, number, number, number, number, number, number, number, number, number];
export const FLAG_AB = 1, FLAG_GEAR = 2, FLAG_CRASHED = 4, FLAG_GROUND = 8, FLAG_RESPAWN = 16, FLAG_SMOKE = 32;

/** Full flight state handed to the crew member who takes the controls: x y z qx qy qz qw vx vy vz throttle gear */
export type Handoff = [number, number, number, number, number, number, number, number, number, number, number, number];

export interface PlayerInfo {
  slot: number;
  userId: string;
  name: string;
  color: number;
  guest: boolean;
  ready: boolean;
  host: boolean;
  /** Joined while a race was running: flies along but is not ranked until the next race. */
  spectating: boolean;
  ping: number;
  /** Aboard another player's jet as second crew member (that player's slot), else null. */
  crewOf: number | null;
  /** Jet owners: the crew member in the second seat (slot) and who holds each role. */
  seat2: number | null;
  flyer: number;
  gunner: number;
  /** Jet owners: flying in formation on this jet (owner slot), and the wing position (1, 2, …). */
  formWith: number | null;
  formPos: number;
  /** Voice chat switched on. */
  voice: boolean;
  /** Team dogfight: 0 or 1 (crew members share their pilot's team); -1 when there are no teams. */
  team: number;
  /** The aircraft type and paint scheme this player flies (a crew member rides in the owner's). */
  aircraft: AircraftId;
  skin: SkinId;
  /** The player's clamped tweaks on top of the paint, if any. */
  mod?: PaintMod;
  /** Verified pilot level and callsign title (from online play the server refereed), if any. */
  level?: number;
  title?: string;
}

export interface RoomInfo {
  code: string;
  /** The map everyone here flies on. */
  world: WorldId;
  mode: RoomMode;
  course: CourseId;
  laps: number;
  start: StartLocation;
  isPublic: boolean;
  /** Strike difficulty. */
  difficulty: Difficulty;
  /** Dogfight in two teams instead of every jet for itself. */
  teams: boolean;
  /** Missiles each jet carries in Strike and Dogfight. */
  missiles: number;
  phase: RoomPhase;
  hostSlot: number;
  players: PlayerInfo[];
  /** Server time the race/battle starts (countdown/racing/battle). */
  startAt: number | null;
  /** Server time the race/battle will be force-finished. */
  endsAt: number | null;
}

export interface RaceResult {
  slot: number;
  userId: string;
  name: string;
  color: number;
  place: number | null;
  timeMs: number | null;
  gates: number;
  best: boolean;
}

export interface BattleRow {
  slot: number;
  name: string;
  color: number;
  /** Owner slot of the jet this player flew in. */
  jet: number;
  /** Team dogfight team, else -1. */
  team: number;
  kills: number;
  deaths: number;
  score: number;
}

export interface RoomListing {
  code: string;
  world: WorldId;
  mode: RoomMode;
  course: CourseId;
  start: StartLocation;
  difficulty: Difficulty;
  teams: boolean;
  phase: RoomPhase;
  players: number;
  host: string;
}

/** Snapshot entry: slot, ageMs (how old the state is vs the snapshot time), the state tuple, race step, rank, hp. */
export type SnapEntry = [number, number, ...StateTuple, number, number, number];
/** Server-simulated entity (bandit or missile): id, kind, state tuple (flags: FLAG_CRASHED when destroyed), hp. */
export type EntEntry = [number, number, ...StateTuple, number];

export type WeaponKind = "gun" | "missile" | "terrain";

/** WebRTC signalling payloads, relayed between two players in a room. */
export type RtcData =
  | { type: "offer" | "answer"; sdp: string }
  | { candidate: string; sdpMid: string | null; sdpMLineIndex: number | null; usernameFragment: string | null };

/** Room settings chosen at creation and changeable by the host in the lobby. */
export interface RoomOptions {
  course: CourseId;
  laps: number;
  start: StartLocation;
  isPublic: boolean;
  difficulty: Difficulty;
  teams: boolean;
  missiles: number;
}

/** Missile loads a host can pick for a room. */
export const MISSILE_CHOICES = [0, 2, 4, 6, 8, 12];
export const DEFAULT_MISSILES = 4;

/** Why a missile ended: hit, pulled off by flares, outmanoeuvred, into the ground, or out of energy. */
export type MissileEnd = "hit" | "decoy" | "evaded" | "ground" | "fuel";

export type ClientMsg =
  | { t: "ping"; c: number }
  // world: the map the sender has loaded. Missing (older pages) means classic.
  | { t: "list"; world?: WorldId }
  | { t: "quick"; mode: RoomMode; world?: WorldId }
  | ({ t: "create"; mode: RoomMode; world?: WorldId } & RoomOptions)
  | { t: "join"; code: string; world?: WorldId }
  | { t: "leave" }
  | { t: "ready"; ready: boolean }
  | ({ t: "config" } & RoomOptions)
  | { t: "team"; team: number }
  | { t: "plane"; aircraft: AircraftId; skin: SkinId; mod?: PaintMod }
  | { t: "start" }
  | { t: "rematch" }
  | { t: "st"; ts: number; d: StateTuple }
  | { t: "chat"; text: string }
  // crew
  | { t: "board"; owner: number }
  | { t: "unboard" }
  | { t: "kickcrew" }
  | { t: "roles"; flyer: number; gunner: number; hs: Handoff | null }
  // formation
  | { t: "form"; leader: number | null }
  // weapons
  | { t: "gun"; ts: number }
  | { t: "lock"; target: number | null }
  | { t: "fire"; target: number }
  | { t: "flare" }
  // voice
  | { t: "voice"; on: boolean }
  | { t: "ptt"; on: boolean }
  | { t: "rtc"; to: number; d: RtcData };

export type ServerMsg =
  | { t: "welcome"; v: number; you: { userId: string; name: string; color: number; guest: boolean }; now: number }
  | { t: "pong"; c: number; s: number }
  | { t: "list"; rooms: RoomListing[] }
  | { t: "room"; room: RoomInfo; you: number }
  | { t: "left"; reason: string }
  /** The room asked for is on the other map: the page has to load that one first. */
  | { t: "world"; code: string; world: WorldId }
  | { t: "snap"; ts: number; p: SnapEntry[]; e: EntEntry[] }
  | { t: "gate"; slot: number; k: number; timeMs: number }
  | { t: "fin"; slot: number; place: number; timeMs: number }
  | { t: "results"; results: RaceResult[]; course: CourseId; laps: number }
  | { t: "chat"; slot: number; name: string; text: string; at: number }
  | { t: "error"; message: string }
  // crew: a role change that needs the receiver's agreement, and a role change that happened
  | { t: "crewreq"; from: number; flyer: number; gunner: number }
  | { t: "crew"; owner: number; flyer: number; gunner: number; hs: Handoff | null }
  // combat
  | { t: "shots"; jet: number; ts: number }
  | { t: "hit"; target: number; by: number; dmg: number; hp: number; kind: WeaponKind }
  | { t: "kill"; victim: number; by: number | null; kind: WeaponKind }
  | { t: "launch"; id: number; by: number; target: number }
  | { t: "mdone"; id: number; x: number; y: number; z: number; hit: boolean; why: MissileEnd }
  | { t: "flare"; jet: number }
  | { t: "wave"; wave: number; waves: number; count: number }
  | { t: "bstat"; wave: number; waves: number; bandits: number; next: number | null; board: BattleRow[]; teamKills: [number, number] | null }
  | { t: "battle"; results: BattleRow[]; mode: RoomMode; victory: boolean; waves: number; winner: number | null; teamKills: [number, number] | null }
  // voice
  | { t: "ptt"; slot: number; on: boolean }
  | { t: "rtc"; from: number; d: RtcData };

const START_LOCATIONS: StartLocation[] = ["kathmandu", "lukla", "pokhara-air", "everest-air"];
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const isCourse = (v: unknown): v is CourseId => typeof v === "string" && (COURSE_IDS as string[]).includes(v);
const isMode = (v: unknown): v is RoomMode => typeof v === "string" && (ROOM_MODES as string[]).includes(v);
const isStart = (v: unknown): v is StartLocation => typeof v === "string" && (START_LOCATIONS as string[]).includes(v);
/** Undefined when missing, null when invalid. */
const parseWorld = (v: unknown): WorldId | undefined | null => (v === undefined || v === "classic" || v === "real" ? v : null);
const isSlot = (v: unknown): v is number => isInt(v, 0, MAX_PLAYERS - 1);
const shortStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export function normalizeRoomCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const c = v.trim().toUpperCase();
  return /^[A-HJ-NP-Z]{4}$/.test(c) ? c : null;
}

/** Farthest position a room on the classic map accepts. */
export const CLASSIC_LIMIT = 400000;

function inWorld(x: number, y: number, z: number): boolean {
  // the classic world is ~300 x 200 km (its rooms check CLASSIC_LIMIT too) and the real one reaches
  // 414 km from its origin; the flight ceiling is well under 20 km
  return Math.abs(x) <= 450000 && Math.abs(z) <= 450000 && y >= -1000 && y <= 30000;
}

function parseHandoff(v: unknown): Handoff | null | undefined {
  if (v === null || v === undefined) return null;
  if (!Array.isArray(v) || v.length !== 12 || !v.every(isNum)) return undefined;
  const h = v as Handoff;
  if (!inWorld(h[0], h[1], h[2]) || Math.hypot(h[7], h[8], h[9]) > 1200 || h[10] < 0 || h[10] > 1) return undefined;
  return h;
}

function parseRtc(v: unknown): RtcData | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const d = v as Record<string, unknown>;
  if (d.type === "offer" || d.type === "answer") {
    return shortStr(d.sdp, 12000) ? { type: d.type, sdp: d.sdp } : null;
  }
  if (!shortStr(d.candidate, 1000)) return null;
  const mid = d.sdpMid ?? null, idx = d.sdpMLineIndex ?? null, frag = d.usernameFragment ?? null;
  if (mid !== null && !shortStr(mid, 64)) return null;
  if (idx !== null && !isInt(idx, 0, 16)) return null;
  if (frag !== null && !shortStr(frag, 256)) return null;
  return { candidate: d.candidate, sdpMid: mid, sdpMLineIndex: idx, usernameFragment: frag };
}

/** Strict parsing of untrusted client messages; returns null for anything malformed. */
export function parseClientMsg(raw: string): ClientMsg | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let m: Record<string, unknown>;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    m = v as Record<string, unknown>;
  } catch {
    return null;
  }
  // everything except signalling is small
  if (raw.length > 2048 && m.t !== "rtc") return null;
  switch (m.t) {
    case "ping": return isNum(m.c) ? { t: "ping", c: m.c } : null;
    case "list": {
      const world = parseWorld(m.world);
      return world === null ? null : { t: "list", ...(world && { world }) };
    }
    case "leave": return { t: "leave" };
    case "start": return { t: "start" };
    case "rematch": return { t: "rematch" };
    case "unboard": return { t: "unboard" };
    case "kickcrew": return { t: "kickcrew" };
    case "flare": return { t: "flare" };
    case "quick": {
      const world = parseWorld(m.world);
      return isMode(m.mode) && world !== null ? { t: "quick", mode: m.mode, ...(world && { world }) } : null;
    }
    case "ready": return typeof m.ready === "boolean" ? { t: "ready", ready: m.ready } : null;
    case "voice": return typeof m.on === "boolean" ? { t: "voice", on: m.on } : null;
    case "ptt": return typeof m.on === "boolean" ? { t: "ptt", on: m.on } : null;
    case "join": {
      const code = normalizeRoomCode(m.code), world = parseWorld(m.world);
      return code && world !== null ? { t: "join", code, ...(world && { world }) } : null;
    }
    case "create":
    case "config": {
      if (!isCourse(m.course) || !isNum(m.laps) || !isStart(m.start) || typeof m.isPublic !== "boolean") return null;
      // difficulty and teams are optional on the wire (older clients): sensible defaults
      if (m.difficulty !== undefined && !isDifficulty(m.difficulty)) return null;
      if (m.teams !== undefined && typeof m.teams !== "boolean") return null;
      if (m.missiles !== undefined && !MISSILE_CHOICES.includes(m.missiles as number)) return null;
      const o: RoomOptions = {
        course: m.course, laps: Math.min(5, Math.max(1, Math.round(m.laps))), start: m.start, isPublic: m.isPublic,
        difficulty: (m.difficulty as Difficulty | undefined) ?? "pilot", teams: (m.teams as boolean | undefined) ?? false,
        missiles: (m.missiles as number | undefined) ?? DEFAULT_MISSILES,
      };
      if (m.t === "config") return { t: "config", ...o };
      const world = parseWorld(m.world);
      return isMode(m.mode) && world !== null ? { t: "create", mode: m.mode, ...(world && { world }), ...o } : null;
    }
    case "team": return isInt(m.team, 0, 1) ? { t: "team", team: m.team } : null;
    case "plane": {
      if (!isAircraft(m.aircraft) || !isSkin(m.skin)) return null;
      const mod = sanitizeMod(m.mod);
      return mod ? { t: "plane", aircraft: m.aircraft, skin: m.skin, mod } : { t: "plane", aircraft: m.aircraft, skin: m.skin };
    }
    case "st": {
      const d = m.d;
      if (!isNum(m.ts) || !Array.isArray(d) || d.length !== 10 || !d.every(isNum)) return null;
      const s = d as StateTuple;
      if (!inWorld(s[0], s[1], s[2])) return null;
      if (s[7] < 0 || s[7] > 1200 || s[8] < 0 || s[8] > 1) return null;
      return { t: "st", ts: m.ts, d: s };
    }
    case "chat": {
      if (typeof m.text !== "string") return null;
      const text = m.text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 140);
      return text ? { t: "chat", text } : null;
    }
    case "board": return isSlot(m.owner) ? { t: "board", owner: m.owner } : null;
    case "roles": {
      if (!isSlot(m.flyer) || !isSlot(m.gunner)) return null;
      const hs = parseHandoff(m.hs);
      return hs === undefined ? null : { t: "roles", flyer: m.flyer, gunner: m.gunner, hs };
    }
    case "form": return m.leader === null || isSlot(m.leader) ? { t: "form", leader: m.leader as number | null } : null;
    case "gun": return isNum(m.ts) ? { t: "gun", ts: m.ts } : null;
    case "lock": return m.target === null || isInt(m.target, 0, 1_000_000) ? { t: "lock", target: m.target as number | null } : null;
    case "fire": return isInt(m.target, 0, 1_000_000) ? { t: "fire", target: m.target } : null;
    case "rtc": {
      if (!isSlot(m.to)) return null;
      const d = parseRtc(m.d);
      return d ? { t: "rtc", to: m.to, d } : null;
    }
    default:
      return null;
  }
}

/** Display names: 2-16 characters of letters (any script), digits, space, _ - . */
export function cleanName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFC").replace(/\s+/g, " ").trim();
  if (s.length < 2 || s.length > 16) return null;
  return /^[\p{L}\p{M}\p{N} _.-]+$/u.test(s) ? s : null;
}

/** Livery colours players can pick (also used to auto-assign distinct colours in a room). */
export const PLAYER_COLORS = [0xdc143c, 0x2f6fe0, 0xf5a623, 0x2bb673, 0x9b59b6, 0x16c1d6, 0xff6fb5, 0xe8e8e8];
export function isPlayerColor(v: unknown): v is number {
  return typeof v === "number" && PLAYER_COLORS.includes(v);
}

/** Round to keep JSON frames small. */
export function packState(d: StateTuple): StateTuple {
  const r1 = (v: number) => Math.round(v * 10) / 10, r4 = (v: number) => Math.round(v * 10000) / 10000;
  return [r1(d[0]), r1(d[1]), r1(d[2]), r4(d[3]), r4(d[4]), r4(d[5]), r4(d[6]), r1(d[7]), Math.round(d[8] * 100) / 100, d[9] | 0];
}

/** Modes where two players can share one jet. */
export function crewAllowed(mode: RoomMode): boolean {
  return mode !== "race";
}

/** Modes with weapons. */
export function isBattleMode(mode: RoomMode): boolean {
  return mode === "combat" || mode === "dogfight";
}
