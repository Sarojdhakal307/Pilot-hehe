import type { FlightRecord, Settings, Stats } from "../types";
import { sanitize, sanitizeSettings } from "../settings";

/** Bump when the stored shape changes, and add a step to migrate(). */
export const SCHEMA_VERSION = 1;
const KEY = "himaljet:data";
const MAX_HISTORY = 200;

export interface SaveData {
  v: number;
  settings: Settings;
  stats: Stats;
  history: FlightRecord[];
  /** Best solo/online race time per "course:laps", in ms. */
  raceBests: Record<string, number>;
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

/** Upgrades older saves in place. Each case falls through to the next version. */
function migrate(raw: Record<string, unknown>): Record<string, unknown> {
  const v = typeof raw.v === "number" ? raw.v : 0;
  if (v < 1) {
    // pre-release saves had no version; nothing to transform but the version stamp
    raw.v = 1;
  }
  return raw;
}

function validRecord(r: unknown): r is FlightRecord {
  if (!r || typeof r !== "object") return false;
  const o = r as Record<string, unknown>;
  return typeof o.id === "string" && typeof o.date === "number" && typeof o.score === "number" && Number.isFinite(o.score)
    && typeof o.duration === "number" && Array.isArray(o.himals) && typeof o.mode === "string";
}

export function loadSave(defaults: Settings): SaveData {
  const fresh: SaveData = { v: SCHEMA_VERSION, settings: defaults, stats: { ...EMPTY_STATS, himalsDiscovered: [] }, history: [], raceBests: {} };
  const s = storageAvailable();
  if (!s) return fresh;
  const text = s.getItem(KEY);
  if (!text) return fresh;
  try {
    const raw = migrate(JSON.parse(text) as Record<string, unknown>);
    return {
      v: SCHEMA_VERSION,
      settings: sanitizeSettings(defaults, raw.settings),
      stats: sanitize({ ...EMPTY_STATS, himalsDiscovered: [] as string[] }, raw.stats),
      history: Array.isArray(raw.history) ? raw.history.filter(validRecord).slice(-MAX_HISTORY) : [],
      raceBests: sanitizeBests(raw.raceBests),
    };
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
    },
  };
}
