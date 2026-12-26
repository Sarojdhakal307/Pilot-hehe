// A pilot's progress, worked out in the browser from every flight. Saved with the rest of the save
// (storage.ts). Pure functions: each takes the old progress and returns a new one.
import type { FlightRecord, Stats } from "../types";
import { PLACES } from "../himals/himals";
import { COURSE_IDS } from "../race/courses";
import { battleXp, flightXp, racePlaceXp, type BattleOutcome, type XpGain } from "./xp";
import { ACHIEVEMENT_IDS, newlyEarned, type Achievement, type AchievementContext } from "./achievements";
import { BANNERS, MAX_BADGES, bannerById, bannerUnlocked, titleUnlocked } from "./cosmetics";
import { levelFor } from "./levels";

export interface PilotRecords {
  /** Seconds flown in total, and the longest single flight. */
  airtime: number;
  longestFlight: number;
  /** km/h. */
  topSpeed: number;
  /** Lowest height above ground (m) on a flight that did not end in a crash; 0 = none yet. */
  lowestPass: number;
  /** Highest height above ground (m). */
  highestAgl: number;
  /** Gentlest touchdown (m/s of sink); 0 = none yet. */
  softestLanding: number;
  /** Most kills in one battle. */
  mostKills: number;
  /** Metres flown in total, and the farthest single flight. */
  distance: number;
  farthestFlight: number;
  /** Races finished without a crash or terrain strike. */
  cleanRaces: number;
}

export interface Progress {
  xp: number;
  flights: number;
  /** Achievement id → when it was earned (ms). */
  achievements: Record<string, number>;
  /** Place id → first visit (ms). */
  passport: Record<string, number>;
  records: PilotRecords;
  landings: { total: number; smooth: number };
  missions: number;
  races: { finished: number; podiums: number; wins: number; courses: string[] };
  battles: { played: number; kills: number; coopWins: number; dogfightWins: number; crewed: number };
  flags: { valleyHop: boolean };
  equipped: { title: string; banner: string; badges: string[] };
  /** The last summary from the server (online play it refereed), if signed in. */
  verified: { xp: number; at: number } | null;
}

export const EMPTY_RECORDS: PilotRecords = {
  airtime: 0, longestFlight: 0, topSpeed: 0, lowestPass: 0, highestAgl: 0, softestLanding: 0, mostKills: 0, distance: 0, farthestFlight: 0, cleanRaces: 0,
};

export function emptyProgress(): Progress {
  return {
    xp: 0, flights: 0, achievements: {}, passport: {}, records: { ...EMPTY_RECORDS },
    landings: { total: 0, smooth: 0 }, missions: 0,
    races: { finished: 0, podiums: 0, wins: 0, courses: [] },
    battles: { played: 0, kills: 0, coopWins: 0, dogfightWins: 0, crewed: 0 },
    flags: { valleyHop: false },
    equipped: { title: "rookie", banner: "dawn", badges: [] },
    verified: null,
  };
}

// ---------------------------------------------------------------- sanitising (stored data is untrusted)

const MAX_XP = 50_000_000;
const num = (v: unknown, max = 1e9) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(max, v) : 0);
const int = (v: unknown, max = 1e9) => Math.round(num(v, max));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function stampMap(v: unknown, allowed: ReadonlySet<string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(obj(v))) if (allowed.has(k) && typeof t === "number" && Number.isFinite(t) && t > 0) out[k] = Math.round(t);
  return out;
}

const PLACE_IDS = new Set(PLACES.map((p) => p.id));
const ACH_IDS = new Set(ACHIEVEMENT_IDS);
const COURSES = new Set<string>(COURSE_IDS);

export function sanitizeProgress(v: unknown): Progress {
  const o = obj(v), e = emptyProgress();
  const r = obj(o.records), l = obj(o.landings), ra = obj(o.races), b = obj(o.battles), f = obj(o.flags), q = obj(o.equipped), ver = obj(o.verified);
  const achievements = stampMap(o.achievements, ACH_IDS);
  const p: Progress = {
    xp: int(o.xp, MAX_XP),
    flights: int(o.flights),
    achievements,
    passport: stampMap(o.passport, PLACE_IDS),
    records: {
      airtime: int(r.airtime), longestFlight: int(r.longestFlight), topSpeed: int(r.topSpeed, 5000), lowestPass: int(r.lowestPass, 100000),
      highestAgl: int(r.highestAgl, 100000), softestLanding: Math.round(num(r.softestLanding, 50) * 100) / 100, mostKills: int(r.mostKills, 1000),
      distance: int(r.distance, 1e12), farthestFlight: int(r.farthestFlight, 1e8), cleanRaces: int(r.cleanRaces),
    },
    landings: { total: int(l.total), smooth: int(l.smooth) },
    missions: int(o.missions),
    races: {
      finished: int(ra.finished), podiums: int(ra.podiums), wins: int(ra.wins),
      courses: Array.isArray(ra.courses) ? [...new Set(ra.courses.filter((c): c is string => typeof c === "string" && COURSES.has(c)))] : [],
    },
    battles: { played: int(b.played), kills: int(b.kills), coopWins: int(b.coopWins), dogfightWins: int(b.dogfightWins), crewed: int(b.crewed) },
    flags: { valleyHop: f.valleyHop === true },
    equipped: e.equipped,
    verified: typeof ver.xp === "number" ? { xp: int(ver.xp, MAX_XP), at: int(ver.at, 1e13) } : null,
  };
  p.equipped = sanitizeEquipped(p, q);
  return p;
}

/** Keeps only cosmetics this pilot has unlocked; falls back to the defaults. */
export function sanitizeEquipped(p: Progress, q: Record<string, unknown>): Progress["equipped"] {
  const level = levelFor(p.xp).level;
  const title = typeof q.title === "string" && titleUnlocked(q.title, level) ? q.title : "rookie";
  const banner = typeof q.banner === "string" && bannerById.has(q.banner) && bannerUnlocked(bannerById.get(q.banner)!, p) ? q.banner : BANNERS[0].id;
  const badges = Array.isArray(q.badges)
    ? [...new Set(q.badges.filter((id): id is string => typeof id === "string" && p.achievements[id] !== undefined))].slice(0, MAX_BADGES)
    : [];
  return { title, banner, badges };
}

// ---------------------------------------------------------------- applying play

export interface ProgressResult {
  progress: Progress;
  /** Records before this result, to show which were broken. */
  recordsBefore: PilotRecords;
  gain: XpGain;
  /** Levels before and after (a level-up when they differ). */
  levelBefore: number;
  levelAfter: number;
  earned: Achievement[];
}

function finishUp(before: Progress, next: Progress, gain: XpGain, ctx: AchievementContext, now: number): ProgressResult {
  next.xp = Math.min(MAX_XP, before.xp + gain.total);
  const earned = newlyEarned(next, ctx);
  if (earned.length) next.achievements = { ...next.achievements, ...Object.fromEntries(earned.map((a) => [a.id, now])) };
  return { progress: next, recordsBefore: before.records, gain, levelBefore: levelFor(before.xp).level, levelAfter: levelFor(next.xp).level, earned };
}

/** A finished solo flight or race run. `raceBest` marks a new personal best time. */
export function applyFlight(p: Progress, rec: FlightRecord, ctx: AchievementContext, raceBest = false, now = Date.now()): ProgressResult {
  const stamped = new Set(Object.keys(p.passport));
  const gain = flightXp(rec, stamped, raceBest);
  const r = p.records;
  const crashed = rec.outcome === "crashed";
  const next: Progress = {
    ...p,
    flights: p.flights + 1,
    passport: { ...p.passport },
    records: {
      ...r,
      airtime: r.airtime + Math.max(0, rec.duration),
      longestFlight: Math.max(r.longestFlight, rec.duration),
      topSpeed: Math.max(r.topSpeed, rec.maxSpeed),
      highestAgl: Math.max(r.highestAgl, rec.maxAgl),
      lowestPass: !crashed && rec.minAgl > 0 && rec.duration >= 30 && (r.lowestPass === 0 || rec.minAgl < r.lowestPass) ? rec.minAgl : r.lowestPass,
      softestLanding: rec.outcome === "landed" && rec.landingSink !== undefined && (r.softestLanding === 0 || rec.landingSink < r.softestLanding)
        ? Math.max(0.01, Math.round(rec.landingSink * 100) / 100) : r.softestLanding,
      distance: r.distance + Math.max(0, Math.min(1e8, rec.distance ?? 0)),
      farthestFlight: Math.max(r.farthestFlight, Math.min(1e8, rec.distance ?? 0)),
      cleanRaces: r.cleanRaces + (rec.race?.clean && rec.race.timeMs !== null ? 1 : 0),
    },
    landings: rec.outcome === "landed"
      ? { total: p.landings.total + 1, smooth: p.landings.smooth + (rec.landingSink !== undefined && rec.landingSink < 1.5 ? 1 : 0) }
      : p.landings,
    missions: p.missions + (rec.mode === "mission" && rec.outcome === "completed" ? 1 : 0),
    races: rec.race && rec.race.timeMs !== null
      ? { ...p.races, finished: p.races.finished + 1, courses: [...new Set([...p.races.courses, rec.race.course])].filter((c) => COURSES.has(c)) }
      : p.races,
  };
  if (!rec.race) {
    for (const id of new Set(rec.places ?? rec.himals)) if (PLACE_IDS.has(id) && next.passport[id] === undefined) next.passport[id] = rec.date || now;
    const places = new Set(rec.places ?? []);
    if (places.has("kathmandu") && places.has("pokhara")) next.flags = { ...p.flags, valleyHop: true };
  }
  return finishUp(p, next, gain, ctx, now);
}

/** An online race result (the place comes from the server's referee). */
export function applyRacePlace(p: Progress, place: number | null, racers: number, ctx: AchievementContext, now = Date.now()): ProgressResult {
  const gain = racePlaceXp(place, racers);
  const next: Progress = {
    ...p,
    races: { ...p.races, podiums: p.races.podiums + (place !== null && place <= 3 && racers >= 2 ? 1 : 0), wins: p.races.wins + (place === 1 && racers >= 2 ? 1 : 0) },
  };
  return finishUp(p, next, gain, ctx, now);
}

/** A battle's end, from the room's results. `coop`: another pilot flew in the room. `crewed`: two in the cockpit. */
export function applyBattle(p: Progress, b: BattleOutcome & { coop: boolean; crewed: boolean }, ctx: AchievementContext, now = Date.now()): ProgressResult {
  const gain = battleXp(b);
  const kills = Math.max(0, Math.floor(b.kills));
  const next: Progress = {
    ...p,
    records: { ...p.records, mostKills: Math.max(p.records.mostKills, kills) },
    battles: {
      played: p.battles.played + 1,
      kills: p.battles.kills + kills,
      coopWins: p.battles.coopWins + (b.mode === "combat" && b.won && b.coop ? 1 : 0),
      dogfightWins: p.battles.dogfightWins + (b.mode === "dogfight" && b.won ? 1 : 0),
      crewed: p.battles.crewed + (b.crewed ? 1 : 0),
    },
  };
  return finishUp(p, next, gain, ctx, now);
}

/** Re-checks achievements that depend on outside data (Strike chapters), without any XP. */
export function recheck(p: Progress, ctx: AchievementContext, now = Date.now()): ProgressResult {
  return finishUp(p, { ...p }, { total: 0, items: [] }, ctx, now);
}

/**
 * The server's summary of refereed online play. It can only raise local XP (a new browser picks
 * up the pilot's online progress); it never lowers it, since local XP also counts solo flights.
 */
export function mergeVerified(p: Progress, verifiedXp: number, now = Date.now()): Progress {
  const xp = Math.max(0, Math.min(MAX_XP, Math.floor(verifiedXp)));
  return { ...p, xp: Math.max(p.xp, xp), verified: { xp, at: now } };
}

/**
 * Builds progress for a save made before progression existed, from what it kept: totals (flights,
 * time, himals) and up to 200 recent flights. Old flights that fell off the history still count
 * towards air time; their discoveries are in the himals list.
 */
export function rebuildProgress(stats: Stats, history: FlightRecord[], raceBests: Record<string, number>, created: number, ctx: AchievementContext): Progress {
  let p = emptyProgress();
  const sorted = [...history].sort((a, b) => a.date - b.date);
  for (const rec of sorted) p = applyFlight(p, rec, ctx, false, rec.date || created).progress;
  // flights and air time beyond the kept history
  const missingFlights = Math.max(0, stats.flights - p.flights);
  const missingTime = Math.max(0, stats.totalFlightTime - p.records.airtime);
  p.flights += missingFlights;
  p.records = { ...p.records, airtime: p.records.airtime + missingTime };
  p.xp += Math.min(300 * Math.max(1, missingFlights), Math.floor(missingTime / 6));
  // himals found by flights that are no longer in the history
  for (const id of stats.himalsDiscovered) {
    if (PLACE_IDS.has(id) && p.passport[id] === undefined) {
      p.passport[id] = created;
      p.xp += 150;
    }
  }
  // courses with a stored best time were finished at least once
  const courses = new Set(p.races.courses);
  for (const k of Object.keys(raceBests)) {
    const c = k.split(":")[0];
    if (COURSES.has(c)) courses.add(c);
  }
  p.races = { ...p.races, courses: [...courses], finished: Math.max(p.races.finished, courses.size) };
  return recheck(p, ctx, created).progress;
}

/** Pick a title, banner or badge set. Anything locked is refused (returns the progress unchanged). */
export function equip(p: Progress, change: Partial<Progress["equipped"]>): Progress {
  const want = { ...p.equipped, ...change };
  const ok = sanitizeEquipped(p, want as unknown as Record<string, unknown>);
  if (ok.title !== want.title || ok.banner !== want.banner || ok.badges.length !== want.badges.length) return p;
  return { ...p, equipped: ok };
}

export interface BrokenRecord {
  label: string;
  /** New value and the old one (the old one is never zero: a first value isn't a record). */
  value: number;
  before: number;
  unit: "s" | "kmh" | "m" | "mps" | "km" | "kills";
}

/** Personal records this result beat. First values don't count: there was nothing to beat. */
export function recordsBroken(r: ProgressResult): BrokenRecord[] {
  const a = r.recordsBefore, b = r.progress.records, out: BrokenRecord[] = [];
  const up = (label: string, k: keyof PilotRecords, unit: BrokenRecord["unit"]) => { if (a[k] > 0 && b[k] > a[k]) out.push({ label, value: b[k], before: a[k], unit }); };
  const down = (label: string, k: keyof PilotRecords, unit: BrokenRecord["unit"]) => { if (a[k] > 0 && b[k] > 0 && b[k] < a[k]) out.push({ label, value: b[k], before: a[k], unit }); };
  up("Top speed", "topSpeed", "kmh");
  up("Longest flight", "longestFlight", "s");
  up("Farthest flight", "farthestFlight", "km");
  down("Lowest pass", "lowestPass", "m");
  up("Highest above ground", "highestAgl", "m");
  down("Softest touchdown", "softestLanding", "mps");
  up("Most kills in a battle", "mostKills", "kills");
  return out;
}

/** Two results from one round (the flight, then its race place or battle), shown as one. */
export function mergeResults(a: ProgressResult, b: ProgressResult): ProgressResult {
  return {
    progress: b.progress,
    recordsBefore: a.recordsBefore,
    gain: { total: a.gain.total + b.gain.total, items: [...a.gain.items, ...b.gain.items] },
    levelBefore: a.levelBefore,
    levelAfter: b.levelAfter,
    earned: [...a.earned, ...b.earned],
  };
}
