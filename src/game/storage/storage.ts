import type { FlightRecord, Settings, Stats } from "../types";
import { sanitize, sanitizeSettings } from "../settings";

/** Bump when the stored shape changes, and add a step to migrate(). */
export const SCHEMA_VERSION = 2;
const KEY = "himaljet:data";
const MAX_HISTORY = 200;

export interface SaveData {
  v: number;
  settings: Settings;
  stats: Stats;
  history: FlightRecord[];
  /** Best solo/online race time per "course:laps", in ms. */
  raceBests: Record<string, number>;
  /** v2: best ranked score per mode (race times live in raceBests). */
  modeBests?: Record<string, number>;
  /** v2: when this pilot first played (ms), for progression and "flying since". */
  profile?: PilotProfile;
}

export interface PilotProfile {
  created: number;
}

export const raceKey = (course: string, laps: number) => `${course}:${laps}`;

function sanitizeBests(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, ms] of Object.entries(v as Record<string, unknown>)) {
    if (/^[a-z]{2,16}:[1-5]$/.test(k) && typeof ms === "number" && Number.isFinite(ms) && ms > 0) out[k] = Math.round(ms);
  }
  return out;
}

function sanitizeModeBests(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (/^[a-z]{2,16}$/.test(k) && typeof n === "number" && Number.isFinite(n) && n > 0) out[k] = Math.round(n);
  }
  return out;
}

function sanitizeProfile(v: unknown, now: number): PilotProfile {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  const c = o.created;
  return { created: typeof c === "number" && Number.isFinite(c) && c > 0 && c <= now ? Math.round(c) : now };
}

export const EMPTY_STATS: Stats = { highScore: 0, totalFlightTime: 0, flights: 0, himalsDiscovered: [] };

function storageAvailable(): Storage | null {
  try {
    const s = window.localStorage;
    const t = "__hj_test__";
    s.setItem(t, t);
    s.removeItem(t);
    return s;
  } catch {
    return null; // private mode, disabled storage or quota
  }
}

/** Upgrades older saves in place. Each step runs in turn, so any old version reaches the newest. */
export function migrate(raw: Record<string, unknown>, now = Date.now()): Record<string, unknown> {
  const v = typeof raw.v === "number" ? raw.v : 0;
  if (v < 1) {
    // pre-release saves had no version; nothing to transform but the version stamp
    raw.v = 1;
  }
  if (v < 2) {
    // v2 adds per-mode bests and a profile. Both are rebuilt from the flight history. Version 1
    // didn't record whether a flight was ranked, so every scored, non-race flight counts.
    const history = Array.isArray(raw.history) ? raw.history.filter(validRecord) : [];
    const bests: Record<string, number> = {};
    let first = now;
    for (const r of history) {
      if (r.date > 0 && r.date < first) first = r.date;
      if (r.race || r.mode === "race" || !(r.score > 0)) continue;
      bests[r.mode] = Math.max(bests[r.mode] ?? 0, Math.round(r.score));
    }
    raw.modeBests = bests;
    raw.profile = { created: first };
    raw.v = 2;
  }
  return raw;
}

function validRecord(r: unknown): r is FlightRecord {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.date === "number" && typeof o.score === "number" && Number.isFinite(o.score)
    && typeof o.duration === "number" && Array.isArray(o.himals) && typeof o.mode === "string";
}

export function freshSave(defaults: Settings, now = Date.now()): SaveData {
  return { v: SCHEMA_VERSION, settings: defaults, stats: { ...EMPTY_STATS, himalsDiscovered: [] }, history: [], raceBests: {}, modeBests: {}, profile: { created: now } };
}

/** Stored text → current save: migrate, then sanitise every field. Throws on unreadable JSON. */
export function parseSave(defaults: Settings, text: string, now = Date.now()): SaveData {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a save");
  const raw = migrate(parsed as Record<string, unknown>, now);
  return {
    v: SCHEMA_VERSION,
    settings: sanitizeSettings(defaults, raw.settings),
    stats: sanitize({ ...EMPTY_STATS, himalsDiscovered: [] as string[] }, raw.stats),
    history: Array.isArray(raw.history) ? raw.history.filter(validRecord).slice(-MAX_HISTORY) : [],
    raceBests: sanitizeBests(raw.raceBests),
    modeBests: sanitizeModeBests(raw.modeBests),
    profile: sanitizeProfile(raw.profile, now),
  };
}

export function loadSave(defaults: Settings): SaveData {
  const fresh = freshSave(defaults);
  const s = storageAvailable();
  if (!s) return fresh;
  const text = s.getItem(KEY);
  if (!text) return fresh;
  try {
    return parseSave(defaults, text);
  } catch {
    // keep the unreadable data aside for debugging, then start clean
    try { s.setItem(`${KEY}:corrupt`, text); } catch { /* ignore */ }
    return fresh;
  }
}

export function writeSave(data: SaveData): void {
  const s = storageAvailable();
  if (!s) return;
  const payload: SaveData = { ...data, v: SCHEMA_VERSION, history: data.history.slice(-MAX_HISTORY) };
  try {
    s.setItem(KEY, JSON.stringify(payload));
  } catch {
    // quota exceeded: drop the oldest half of the history and retry once
    try { s.setItem(KEY, JSON.stringify({ ...payload, history: payload.history.slice(-MAX_HISTORY / 2) })); } catch { /* give up */ }
  }
}

/** Applies a finished flight to stats + history. Returns the new data and whether it is a new best. */
export function recordFlight(data: SaveData, rec: FlightRecord, ranked: boolean): { data: SaveData; newBest: boolean } {
  const bests = { ...(data.raceBests ?? {}) };
  let raceBest = false;
  if (rec.race && rec.race.timeMs !== null) {
    const key = raceKey(rec.race.course, rec.race.laps);
    if (bests[key] === undefined || rec.race.timeMs < bests[key]) {
      raceBest = true;
      bests[key] = rec.race.timeMs;
    }
  }
  const scoreBest = !rec.race && ranked && rec.score > data.stats.highScore && rec.score > 0;
  const modeBests = { ...(data.modeBests ?? {}) };
  if (!rec.race && ranked && rec.score > 0 && rec.score > (modeBests[rec.mode] ?? 0)) modeBests[rec.mode] = Math.round(rec.score);
  const newBest = scoreBest || raceBest;
  const discovered = new Set(data.stats.himalsDiscovered);
  rec.himals.forEach((h) => discovered.add(h));
  return {
    newBest,
    data: {
      ...data,
      stats: {
        highScore: scoreBest ? Math.round(rec.score) : data.stats.highScore,
        totalFlightTime: data.stats.totalFlightTime + rec.duration,
        flights: data.stats.flights + 1,
        himalsDiscovered: [...discovered],
      },
      history: [...data.history, rec].slice(-MAX_HISTORY),
      raceBests: bests,
      modeBests,
    },
  };
}
