import type { FlightRecord, Settings, Stats } from "../types";
import { sanitize, sanitizeSettings } from "../settings";
import { applyFlight, emptyProgress, rebuildProgress, sanitizeProgress, type Progress, type ProgressResult } from "../progression/progress";
import type { AchievementContext } from "../progression/achievements";
import { CHALLENGE_KEY_RE, challengeKey } from "../challenge/defs";

/** Bump when the stored shape changes, and add a step to migrate(). */
export const SCHEMA_VERSION = 3;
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
  /** v3: XP, achievements, passport, records and cosmetics (progression/progress.ts). */
  progress: Progress;
  /** Best Landing Challenge score per "approach:difficulty" (optional: older saves have none). */
  landingBests?: Record<string, number>;
  /** Best challenge score per "kind:variant:difficulty" (optional: older saves have none). */
  challengeBests?: Record<string, number>;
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

function sanitizeLandingBests(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (/^[a-z0-9]{2,16}:(cadet|pilot|ace)$/.test(k) && typeof n === "number" && Number.isFinite(n) && n > 0) out[k] = Math.min(10_000, Math.round(n));
  }
  return out;
}

function sanitizeChallengeBests(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (CHALLENGE_KEY_RE.test(k) && typeof n === "number" && Number.isFinite(n) && n > 0) out[k] = Math.min(10_000, Math.round(n));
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
  if (v < 3) {
    // v3 adds pilot progress. parseSave() rebuilds it from the sanitised history and totals,
    // because that needs the cleaned data; here the version stamp is enough.
    delete raw.progress;
    raw.v = 3;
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
  return {
    v: SCHEMA_VERSION, settings: defaults, stats: { ...EMPTY_STATS, himalsDiscovered: [] }, history: [], raceBests: {}, modeBests: {}, profile: { created: now },
    progress: emptyProgress(),
  };
}

const NO_CTX: AchievementContext = { strike: {} };

/**
 * Stored text → current save: migrate, then sanitise every field. Throws on unreadable JSON.
 * `ctx` is outside data some achievements need (Strike chapters), used when progress is rebuilt.
 */
export function parseSave(defaults: Settings, text: string, now = Date.now(), ctx: AchievementContext = NO_CTX): SaveData {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not a save");
  const raw = migrate(parsed as Record<string, unknown>, now);
  const stats = sanitize({ ...EMPTY_STATS, himalsDiscovered: [] as string[] }, raw.stats);
  const history = Array.isArray(raw.history) ? raw.history.filter(validRecord).slice(-MAX_HISTORY) : [];
  const raceBests = sanitizeBests(raw.raceBests);
  const profile = sanitizeProfile(raw.profile, now);
  return {
    v: SCHEMA_VERSION,
    settings: sanitizeSettings(defaults, raw.settings),
    stats,
    history,
    raceBests,
    modeBests: sanitizeModeBests(raw.modeBests),
    landingBests: sanitizeLandingBests(raw.landingBests),
    challengeBests: sanitizeChallengeBests(raw.challengeBests),
    profile,
    progress: raw.progress && typeof raw.progress === "object"
      ? sanitizeProgress(raw.progress)
      : rebuildProgress(stats, history, raceBests, profile.created, ctx),
  };
}

export function loadSave(defaults: Settings, ctx: AchievementContext = NO_CTX): SaveData {
  const fresh = freshSave(defaults);
  const s = storageAvailable();
  if (!s) return fresh;
  const text = s.getItem(KEY);
  if (!text) return fresh;
  try {
    return parseSave(defaults, text, Date.now(), ctx);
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

/**
 * Applies a finished flight to stats, history and pilot progress. Returns the new data, whether
 * it is a new best, and what the flight earned.
 */
export function recordFlight(data: SaveData, rec: FlightRecord, ranked: boolean, ctx: AchievementContext = NO_CTX): { data: SaveData; newBest: boolean; progress: ProgressResult } {
  const bests = { ...(data.raceBests ?? {}) };
  let raceBest = false;
  if (rec.race && rec.race.timeMs !== null) {
    const key = raceKey(rec.race.course, rec.race.laps);
    if (bests[key] === undefined || rec.race.timeMs < bests[key]) {
      raceBest = true;
      bests[key] = rec.race.timeMs;
    }
  }
  // landing scores are out of 10,000 and kept per approach: they never count as the flight high score
  const landingBests = { ...(data.landingBests ?? {}) };
  let landingBest = false;
  let landingBeaten = false;
  if (rec.landing && rec.landing.score > 0) {
    const key = `${rec.landing.approach}:${rec.landing.difficulty}`;
    if (rec.landing.score > (landingBests[key] ?? 0)) {
      landingBeaten = landingBests[key] !== undefined;
      landingBests[key] = Math.round(rec.landing.score);
      landingBest = true;
    }
  }
  // challenges likewise: per kind, variant and difficulty
  const challengeBests = { ...(data.challengeBests ?? {}) };
  let challengeBest = false;
  let challengeBeaten = false;
  if (rec.challenge && rec.challenge.score > 0) {
    const key = challengeKey(rec.challenge.kind, rec.challenge.variant, rec.challenge.difficulty);
    if (CHALLENGE_KEY_RE.test(key) && rec.challenge.score > (challengeBests[key] ?? 0)) {
      challengeBeaten = challengeBests[key] !== undefined;
      challengeBests[key] = Math.min(10_000, Math.round(rec.challenge.score));
      challengeBest = true;
    }
  }
  const scored = !rec.race && !rec.landing && !rec.challenge;
  const scoreBest = scored && ranked && rec.score > data.stats.highScore && rec.score > 0;
  const modeBests = { ...(data.modeBests ?? {}) };
  if (scored && ranked && rec.score > 0 && rec.score > (modeBests[rec.mode] ?? 0)) modeBests[rec.mode] = Math.round(rec.score);
  const newBest = scoreBest || raceBest || landingBest || challengeBest;
  const discovered = new Set(data.stats.himalsDiscovered);
  rec.himals.forEach((h) => discovered.add(h));
  const progress = applyFlight(data.progress, rec, ctx, raceBest || landingBeaten || challengeBeaten);
  return {
    newBest,
    progress,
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
      landingBests,
      challengeBests,
      progress: progress.progress,
    },
  };
}
