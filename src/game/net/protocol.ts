// Wire protocol between the browser and the game server (WebSocket, JSON text frames).
// Shared by both sides. Positions are world metres, times are server epoch milliseconds.
import { COURSE_IDS, type CourseId } from "../race/courses";
import type { StartLocation } from "../types";

export const PROTOCOL_VERSION = 1;
export const SNAPSHOT_HZ = 20;
export const STATE_HZ = 20;
export const MAX_PLAYERS = 8;
export const MAX_MESSAGE_BYTES = 4096;

export type RoomMode = "race" | "free";
export type RoomPhase = "lobby" | "countdown" | "racing" | "results" | "free";

/** Own-jet state sent at STATE_HZ: x y z qx qy qz qw speed throttle flags */
export type StateTuple = [number, number, number, number, number, number, number, number, number, number];
export const FLAG_AB = 1, FLAG_GEAR = 2, FLAG_CRASHED = 4, FLAG_GROUND = 8, FLAG_RESPAWN = 16;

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
}

export interface RoomInfo {
  code: string;
  mode: RoomMode;
  course: CourseId;
  laps: number;
  start: StartLocation;
  isPublic: boolean;
  phase: RoomPhase;
  hostSlot: number;
  players: PlayerInfo[];
  /** Server time the race starts (countdown/racing). */
  startAt: number | null;
  /** Server time the race will be force-finished. */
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

export interface RoomListing {
  code: string;
  mode: RoomMode;
  course: CourseId;
  phase: RoomPhase;
  players: number;
  host: string;
}

/** Snapshot entry: slot, ageMs (how old the state is vs the snapshot time), the state tuple, race step, rank. */
export type SnapEntry = [number, number, ...StateTuple, number, number];

export type ClientMsg =
  | { t: "ping"; c: number }
  | { t: "list" }
  | { t: "quick"; mode: RoomMode }
  | { t: "create"; mode: RoomMode; course: CourseId; laps: number; start: StartLocation; isPublic: boolean }
  | { t: "join"; code: string }
  | { t: "leave" }
  | { t: "ready"; ready: boolean }
  | { t: "config"; course: CourseId; laps: number; start: StartLocation; isPublic: boolean }
  | { t: "start" }
  | { t: "rematch" }
  | { t: "st"; ts: number; d: StateTuple }
  | { t: "chat"; text: string };

export type ServerMsg =
  | { t: "welcome"; v: number; you: { userId: string; name: string; color: number; guest: boolean }; now: number }
  | { t: "pong"; c: number; s: number }
  | { t: "list"; rooms: RoomListing[] }
  | { t: "room"; room: RoomInfo; you: number }
  | { t: "left"; reason: string }
  | { t: "snap"; ts: number; p: SnapEntry[] }
  | { t: "gate"; slot: number; k: number; timeMs: number }
  | { t: "fin"; slot: number; place: number; timeMs: number }
  | { t: "results"; results: RaceResult[]; course: CourseId; laps: number }
  | { t: "chat"; slot: number; name: string; text: string; at: number }
  | { t: "error"; message: string };

const START_LOCATIONS: StartLocation[] = ["kathmandu", "lukla", "pokhara-air", "everest-air"];
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCourse = (v: unknown): v is CourseId => typeof v === "string" && (COURSE_IDS as string[]).includes(v);
const isMode = (v: unknown): v is RoomMode => v === "race" || v === "free";
const isStart = (v: unknown): v is StartLocation => typeof v === "string" && (START_LOCATIONS as string[]).includes(v);

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export function normalizeRoomCode(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const c = v.trim().toUpperCase();
  return /^[A-HJ-NP-Z]{4}$/.test(c) ? c : null;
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
  switch (m.t) {
    case "ping": return isNum(m.c) ? { t: "ping", c: m.c } : null;
    case "list": return { t: "list" };
    case "leave": return { t: "leave" };
    case "start": return { t: "start" };
    case "rematch": return { t: "rematch" };
    case "quick": return isMode(m.mode) ? { t: "quick", mode: m.mode } : null;
    case "ready": return typeof m.ready === "boolean" ? { t: "ready", ready: m.ready } : null;
    case "join": {
      const code = normalizeRoomCode(m.code);
      return code ? { t: "join", code } : null;
    }
    case "create":
    case "config": {
      if (!isCourse(m.course) || !isNum(m.laps) || !isStart(m.start) || typeof m.isPublic !== "boolean") return null;
      const laps = Math.min(5, Math.max(1, Math.round(m.laps)));
      if (m.t === "config") return { t: "config", course: m.course, laps, start: m.start, isPublic: m.isPublic };
      return isMode(m.mode) ? { t: "create", mode: m.mode, course: m.course, laps, start: m.start, isPublic: m.isPublic } : null;
    }
    case "st": {
      const d = m.d;
      if (!isNum(m.ts) || !Array.isArray(d) || d.length !== 10 || !d.every(isNum)) return null;
      const s = d as StateTuple;
      // world is ~300 x 200 km, flight ceiling well under 20 km
      if (Math.abs(s[0]) > 400000 || Math.abs(s[2]) > 400000 || s[1] < -1000 || s[1] > 30000) return null;
      if (s[7] < 0 || s[7] > 1200 || s[8] < 0 || s[8] > 1) return null;
      return { t: "st", ts: m.ts, d: s };
    }
    case "chat": {
      if (typeof m.text !== "string") return null;
      const text = m.text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 140);
      return text ? { t: "chat", text } : null;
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
