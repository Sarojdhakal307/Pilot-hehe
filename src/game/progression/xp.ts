// How much XP each kind of play earns. Shared by the browser (all play) and the game server
// (online races and battles, which it has refereed itself), so both agree on the numbers.
import type { FlightRecord } from "../types";
import type { Difficulty } from "../combat/campaign";
import { PLACES } from "../himals/himals";

export interface XpItem {
  label: string;
  xp: number;
}

export interface XpGain {
  total: number;
  items: XpItem[];
}

/** Touchdowns gentler than this (m/s of sink) count as smooth. */
export const SMOOTH_SINK = 1.5;
/** Flights shorter than this earn nothing (stops restart farming). */
export const MIN_FLIGHT_S = 15;

const AIRTIME_S_PER_XP = 6;
const AIRTIME_CAP = 300;
const NEW_HIMAL = 150;
const NEW_LANDMARK = 75;
const REVISIT = 10;
const LANDED = 60;
const SMOOTH = 40;
const MISSION = 150;
const LOW_PASS = 25;
const SCORE_DIV = 200;
const SCORE_CAP = 250;
const RACE_FINISH = 100;
const RACE_GATE = 3;
const RACE_BEST = 60;
const RACE_CLEAN = 50;
const LANDING_MEDAL = { gold: 300, silver: 200, bronze: 100 } as const;
const LANDING_BEST = 60;
const CHALLENGE_DONE = 60;

const kindOf = new Map(PLACES.map((p) => [p.id, p.kind]));

function gain(items: XpItem[]): XpGain {
  const kept = items.filter((i) => i.xp > 0).map((i) => ({ label: i.label, xp: Math.round(i.xp) }));
  return { total: kept.reduce((s, i) => s + i.xp, 0), items: kept };
}

/**
 * XP for one solo flight or race run. `stamped` is the passport before this flight, so first
 * visits pay more than repeats. `raceBest` marks a new personal best time.
 */
export function flightXp(rec: FlightRecord, stamped: ReadonlySet<string>, raceBest = false): XpGain {
  if (rec.challenge) {
    // a challenge pays for the result: finishing, the medal and a new best
    const c = rec.challenge;
    if (c.fail !== null || !(c.score > 0)) return { total: 0, items: [] };
    const items: XpItem[] = [{ label: "Challenge flown", xp: CHALLENGE_DONE }];
    if (c.medal) items.push({ label: `${c.medal[0].toUpperCase()}${c.medal.slice(1)} medal`, xp: LANDING_MEDAL[c.medal] });
    if (raceBest) items.push({ label: "Personal best", xp: LANDING_BEST });
    return gain(items);
  }
  if (rec.landing) {
    // a landing challenge pays for the landing itself, not for sightseeing on the approach
    const l = rec.landing;
    if (l.fail !== null) return { total: 0, items: [] };
    const items: XpItem[] = [{ label: "Landing", xp: LANDED }];
    if (l.sink !== null && l.sink < SMOOTH_SINK) items.push({ label: "Smooth touchdown", xp: SMOOTH });
    if (l.medal) items.push({ label: `${l.medal[0].toUpperCase()}${l.medal.slice(1)} medal`, xp: LANDING_MEDAL[l.medal] });
    if (raceBest) items.push({ label: "Personal best", xp: LANDING_BEST });
    return gain(items);
  }
  if (rec.duration < MIN_FLIGHT_S && !(rec.race && rec.race.timeMs !== null)) return { total: 0, items: [] };
  const items: XpItem[] = [{ label: "Air time", xp: Math.min(AIRTIME_CAP, Math.floor(rec.duration / AIRTIME_S_PER_XP)) }];
  if (rec.race) {
    const r = rec.race;
    if (r.timeMs !== null) items.push({ label: "Race finished", xp: RACE_FINISH });
    items.push({ label: `Gates ×${r.gates}`, xp: r.gates * RACE_GATE });
    if (raceBest && r.timeMs !== null) items.push({ label: "Personal best", xp: RACE_BEST });
    if (r.clean && r.timeMs !== null) items.push({ label: "Clean flight", xp: RACE_CLEAN });
    return gain(items);
  }
  const places = rec.places ?? rec.himals;
  let fresh = 0, again = 0;
  for (const id of new Set(places)) {
    const kind = kindOf.get(id);
    if (!kind) continue;
    if (!stamped.has(id)) fresh += kind === "himal" ? NEW_HIMAL : NEW_LANDMARK;
    else if (kind === "himal") again += REVISIT;
  }
  items.push({ label: "New places", xp: fresh }, { label: "Revisits", xp: again });
  if (rec.outcome === "landed") {
    items.push({ label: "Landing", xp: LANDED });
    if (rec.landingSink !== undefined && rec.landingSink < SMOOTH_SINK) items.push({ label: "Smooth touchdown", xp: SMOOTH });
  }
  if (rec.mode === "mission" && rec.outcome === "completed") items.push({ label: "Mission complete", xp: MISSION });
  if (rec.outcome !== "crashed" && rec.minAgl > 0 && rec.minAgl < 30 && rec.duration >= 60) items.push({ label: "Low pass", xp: LOW_PASS });
  if ((rec.mode === "score" || rec.mode === "mission") && rec.score > 0) items.push({ label: "Score", xp: Math.min(SCORE_CAP, rec.score / SCORE_DIV) });
  return gain(items);
}

/** An online race place, refereed by the server (on top of the run's own XP). */
export function racePlaceXp(place: number | null, racers: number): XpGain {
  if (place === null || racers < 2) return { total: 0, items: [] };
  const beaten = Math.max(0, racers - place);
  return gain([
    { label: place === 1 ? "Race won" : place <= 3 ? "Podium" : "Place", xp: (place === 1 ? 120 : place <= 3 ? 60 : 0) },
    { label: `Pilots beaten ×${beaten}`, xp: beaten * 15 },
  ]);
}

/** The whole online race, as the server credits it: finish, gates and place. */
export function onlineRaceXp(row: { timeMs: number | null; place: number | null; gates: number }, racers: number): number {
  const finish = row.timeMs !== null ? RACE_FINISH : 0;
  return finish + Math.max(0, row.gates) * RACE_GATE + racePlaceXp(row.place, racers).total;
}

const DIFF_MULT: Record<Difficulty, number> = { recruit: 1, pilot: 1.5, ace: 2 };
const KILL_CAP = 25;

export interface BattleOutcome {
  mode: "combat" | "dogfight";
  kills: number;
  /** Strike: the wing won the chapter. Dogfight: this pilot (or their team) won. */
  won: boolean;
  difficulty: Difficulty;
}

/** One online battle (Strike or Dogfight). Kills and the outcome come from the server's referee. */
export function battleXp(b: BattleOutcome): XpGain {
  const kills = Math.max(0, Math.min(KILL_CAP, Math.floor(b.kills)));
  const items: XpItem[] = [
    { label: "Sortie flown", xp: 50 },
    { label: `Kills ×${kills}`, xp: kills * 40 },
  ];
  if (b.won) items.push(b.mode === "combat"
    ? { label: "Chapter won", xp: 200 * DIFF_MULT[b.difficulty] }
    : { label: "Dogfight won", xp: 150 });
  return gain(items);
}
