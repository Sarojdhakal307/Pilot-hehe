// Phase 10 challenges: the shared catalogue. Each challenge kind has variants (where it is
// flown), three difficulties, a briefing and medals out of 10,000. Pure data: no DOM, no Three.
import { MEDAL_AT, type Medal } from "../landing/landing";
import type { FlagName } from "../flags";

export type ChallengeKind = "airshow" | "formation" | "trials" | "rescue" | "storm";
export const CHALLENGE_KINDS: ChallengeKind[] = ["airshow", "formation", "trials", "rescue", "storm"];
export type ChallengeDifficulty = "cadet" | "pilot" | "ace";
export const CHALLENGE_DIFFICULTIES: ChallengeDifficulty[] = ["cadet", "pilot", "ace"];

export const CHALLENGE_MAX = 10_000;

export interface ChallengeVariant {
  id: string;
  name: string;
  blurb: string;
  tips: string[];
}

export interface ChallengeLevel {
  name: string;
  blurb: string;
  /** Seconds to finish. */
  timeLimit: number;
}

export interface ChallengeDef {
  kind: ChallengeKind;
  name: string;
  /** One line for the challenge list. */
  line: string;
  icon: string;
  color: string;
  flag: FlagName;
  /** What the challenge is, for the briefing. */
  intro: string;
  /** How to fly it, step by step, for a difficulty (the tutorial on the briefing). */
  how(d: ChallengeDifficulty): string[];
  variants: ChallengeVariant[];
  levels: Record<ChallengeDifficulty, ChallengeLevel>;
  /** The briefing's objectives for a difficulty. */
  objectives(d: ChallengeDifficulty): string[];
  /** Why a failed attempt failed, by code. */
  failText: Record<string, string>;
}

const COMMON_FAIL: Record<string, string> = { crash: "Crashed", timeup: "Out of time", quit: "Flight ended early" };

export const CHALLENGES: Record<ChallengeKind, ChallengeDef> = {
  airshow: {
    kind: "airshow", name: "Aerobatic Airshow", line: "Fly a display sequence for the crowd", icon: "star", color: "#ff7ab8",
    flag: "airshow",
    intro: "Fly a display over the show centre. Each manoeuvre is judged as you fly it: hold your heading and height through rolls and loops, and stay inside the display box and above the show floor.",
    how: (d) => [
      "Aileron roll: full stick left or right, nothing else, until you are upright again.",
      "Loop: wings level, full back stick, keep pulling over the top and down until level.",
      "Knife edge: bank 90° and hold it for 3 seconds. Pull a little to stop the nose dropping.",
      "Inverted pass: roll upside down and push to hold your height for 4 seconds.",
      "Immelmann: half a loop up, then half a roll at the top to fly away upright the other way.",
      "Split-S: half a roll to inverted, then pull through half a loop down. You lose a lot of height.",
    ].slice(0, d === "cadet" ? 4 : d === "pilot" ? 5 : 6),
    variants: [
      { id: "phewa", name: "Phewa Lake", blurb: "Over the lake at Pokhara, Machhapuchhre behind the crowd.", tips: ["The lake is low: plenty of air for loops.", "Sarangkot ridge is north of the box. Turn back early."] },
      { id: "valley", name: "Kathmandu Valley", blurb: "Above Tundikhel in the middle of the city.", tips: ["The valley is wide and flat: a forgiving box.", "Keep loops tight: the box is 1,300 m up already."] },
      { id: "everest", name: "Sagarmatha Summit", blurb: "A display over the top of the world, in very thin air.", tips: ["The air is thin: loops are huge and the jet is slow to recover.", "Use full throttle and afterburner before a loop."] },
    ],
    levels: {
      cadet: { name: "Cadet", blurb: "Four manoeuvres in any order. A wide box, gentle judging.", timeLimit: 420 },
      pilot: { name: "Pilot", blurb: "Five manoeuvres in a set order, with the Immelmann.", timeLimit: 420 },
      ace: { name: "Ace", blurb: "Six manoeuvres in order, a tight box and strict judges.", timeLimit: 360 },
    },
    objectives: (d) => [
      d === "cadet" ? "Fly the four manoeuvres in any order" : `Fly the ${d === "pilot" ? "five" : "six"} manoeuvres in order`,
      "Hold your heading and height through each one",
      "Stay inside the display box and above the show floor",
    ],
    failText: { ...COMMON_FAIL, quit: "No manoeuvres flown" },
  },
  formation: {
    kind: "formation", name: "Formation Challenge", line: "Hold your slot on the lead's wing", icon: "formation", color: "#7fd3ff",
    flag: "formation",
    intro: "Fly as wingman to an AI lead round a circuit. The closer you hold your slot, and the longer, the higher you score. Don't lose the lead and don't hit it.",
    how: (d) => [
      "You start in the slot. Match the lead's speed first: watch the speeds under the slot name.",
      "Small corrections: the cue says which way the slot is (move up, drop back, left, right, higher, lower).",
      "In turns the lead banks: bank with it and pull a little to stay level with it.",
      ...(d === "cadet" ? [] : ["When the lead calls a new slot you have 8 seconds to get there before the judging starts again."]),
      ...(d === "ace" ? ["On Ace the lead speeds up and slows down: keep a hand on the throttle."] : []),
    ],
    variants: [
      { id: "phewa", name: "Pokhara Valley", blurb: "An oval over Pokhara and Phewa Lake, past Sarangkot.", tips: ["The route climbs over the hills south of the lake: add power before the climb.", "Turns are right-hand: the right wing is on the inside."] },
      { id: "valley", name: "Kathmandu Valley", blurb: "An oval over the capital, inside the valley rim.", tips: ["The flattest route: the best place to learn the slot.", "Fly level with the lead, not above it: it hides the wing."] },
      { id: "chitwan", name: "Chitwan Plains", blurb: "A long oval low over the Terai, with long straights.", tips: ["Long straights: settle the speed and hold it.", "Thick air down here: the jet answers the throttle quickly."] },
    ],
    levels: {
      cadet: { name: "Cadet", blurb: "Right wing only, a slow lead and wide judging.", timeLimit: 480 },
      pilot: { name: "Pilot", blurb: "Slot changes on call, a faster lead.", timeLimit: 420 },
      ace: { name: "Ace", blurb: "Frequent slot changes, a lead that changes speed, tight judging.", timeLimit: 420 },
    },
    objectives: (d) => [
      d === "cadet" ? "Hold the right wing for the whole circuit" : "Hold each slot the lead calls",
      "Stay within the judging distance of your slot",
      "Never break away, and never fly into the lead",
    ],
    failText: { ...COMMON_FAIL, quit: "Left the formation", collision: "Flew into the lead", lost: "Lost the lead" },
  },
  trials: {
    kind: "trials", name: "Sky Trials", line: "Gates with a test of skill at each", icon: "gauge", color: "#ffb347",
    flag: "trials",
    intro: "A course of gates, each with its own trial: through it fast, slow with the gear down, upside down, on a knife edge, dead centre or climbing. Meet the trials and beat the par time.",
    how: (d) => [
      "The panel shows the next gate's trial as soon as you pass the one before. Set up early.",
      "Speed gates: dive a little and use the afterburner on the way in.",
      "Slow and dirty: throttle back, lower the gear, then raise it again after the gate.",
      d === "cadet" ? "Bullseye: line up from far out and fly straight at the middle." : "Knife edge and climbing gates: roll or pull in the last second, then level out.",
      ...(d === "ace" ? ["Inverted gate: roll over before the gate and push to hold your height."] : []),
      "A missed gate has to be flown again before the next one counts.",
    ],
    variants: [
      { id: "phewa", name: "Phewa Sprint", blurb: "A short loop over Pokhara: lake, ridge, gorge and lake again.", tips: ["Low ground and short legs: plan the slow gate before you reach it.", "The loop finishes back through the first gate."] },
      { id: "kaligandaki", name: "Kali Gandaki Gorge", blurb: "Up the world's deepest gorge, between Dhaulagiri and Annapurna.", tips: ["The walls are close: keep knife-edge passes short.", "Climbing gates come where the valley floor rises."] },
      { id: "khumbu", name: "Khumbu Run", blurb: "Lukla to Everest: high, thin air and tight valleys.", tips: ["Thin air: the jet is slow to accelerate for speed gates.", "The last gate is over the summit: climb early."] },
    ],
    levels: {
      cadet: { name: "Cadet", blurb: "A trial at every other gate, generous limits.", timeLimit: 420 },
      pilot: { name: "Pilot", blurb: "A trial at every gate, with knife-edge and climbing gates.", timeLimit: 420 },
      ace: { name: "Ace", blurb: "Every gate, tight limits, an inverted gate.", timeLimit: 360 },
    },
    objectives: () => [
      "Fly through every gate in order",
      "Meet the trial at each gate as you pass it",
      "Finish inside the par time",
    ],
    failText: { ...COMMON_FAIL, quit: "Left the course" },
  },
  rescue: {
    kind: "rescue", name: "Search & Rescue", line: "Find the survivors, then land at base", icon: "rescue", color: "#ff8a5c",
    flag: "rescue",
    intro: "Trekkers are missing in the hills. Smoke columns mark where they are: fly a low, slow pass over each one to find them, then fly home and land at the base runway. Find them all, land softly and be quick.",
    how: (d) => [
      "The marker points at the nearest survivor you have not found. Head for the smoke.",
      `Slow down early: a pass counts within ${RESCUE_HOW[d].radius} m of the smoke, under ${RESCUE_HOW[d].agl} m above the site and ${RESCUE_HOW[d].speed} km/h (a little faster over the highest sites, where the air is thin).`,
      "The panel says what is missing: lower, slower or closer. Climb away before the next one.",
      d === "ace" ? "With everyone found, fly home: no hoops on Ace, so line up with the runway yourself." : "With everyone found, follow the hoops to the runway.",
      "Gear down (G) for the landing: the flaps come with it. Throttle to idle on the ground to brake, and stop on the runway.",
    ],
    variants: [
      { id: "valley", name: "Kathmandu Valley", blurb: "The hills round the valley rim, home to Kathmandu.", tips: ["The valley rim is gentle: the place to learn the low pass.", "Shivapuri and Nagarkot sit on ridges: come in along the ridge, not across it."] },
      { id: "langtang", name: "Langtang", blurb: "North of Kathmandu: a long flight to the Langtang valley and back.", tips: ["The survivors are 15–20 km out: climb over the hills on the way.", "The Langtang valley is narrow: fly along it, not across it."] },
      { id: "khumbu", name: "Khumbu", blurb: "Villages in the Everest valleys, home to Lukla's short strip.", tips: ["Steep valleys and thin air: slow down early and keep power on.", "Lukla is only 1,500 m long: land on the first third."] },
    ],
    levels: {
      cadet: { name: "Cadet", blurb: "Three survivors, a wide search pass, hoops home.", timeLimit: 720 },
      pilot: { name: "Pilot", blurb: "Four survivors, a lower and slower pass, hoops home.", timeLimit: 720 },
      ace: { name: "Ace", blurb: "Five survivors, a strict pass and no hoops home.", timeLimit: 660 },
    },
    objectives: (d) => [
      `Find all ${d === "cadet" ? "three" : d === "pilot" ? "four" : "five"} survivors with a low, slow pass`,
      "Fly home and land on the base runway",
      "Stop on the runway, inside the par time",
    ],
    failText: { ...COMMON_FAIL, quit: "Called off the search", offbase: "Landed away from base" },
  },
  storm: {
    kind: "storm", name: "Extreme Weather Survival", line: "Fly the checkpoints through a storm", icon: "storm", color: "#8fa6ff",
    flag: "storm",
    intro: "A storm has closed in. Fly the checkpoints out through fog, snow and rough air. The dark towers are storm cells: inside them the air is violent and lightning strikes the jet. Too many strikes and the jet is lost.",
    how: (d) => [
      "The marker points at the next checkpoint, and the panel says how high it is. Climb or descend early: the fog hides the ground.",
      "Go round the dark storm cells. The deeper in you are, the more often lightning strikes.",
      `Each strike costs ${STORM_HOW[d].damage}% of the airframe. At 0% the jet is lost.`,
      "Gusts push the jet about: fly a little faster than usual and keep the wings level.",
      ...(d === "ace" ? ["On Ace there are more cells and they are bigger: plan the way round before you reach them."] : []),
    ],
    variants: [
      { id: "valley", name: "Valley Thunderstorm", blurb: "A thunderstorm over the Kathmandu Valley, round the rim from Budhanilkantha.", tips: ["The valley rim is the lowest ground: go round cells over the city.", "The checkpoints are over the hills: watch the height on the panel."] },
      { id: "monsoon", name: "Monsoon Front", blurb: "From Dhading through the Trishuli hills into the valley, ahead of the monsoon.", tips: ["Long legs: the cells sit in the middle of them, so turn away early.", "The front is wet and low: the fog is thickest in the cells."] },
      { id: "khumbu", name: "Khumbu Blizzard", blurb: "Down the Everest valleys from Lobuche to Lukla in a blizzard.", tips: ["Thin, cold air up high: the jet is slow to answer.", "The valleys are narrow: there is little room to go round a cell."] },
    ],
    levels: {
      cadet: { name: "Cadet", blurb: "Two storm cells, light snow, gentle gusts, wide checkpoints.", timeLimit: 360 },
      pilot: { name: "Pilot", blurb: "Three cells, thicker fog and snow, stronger gusts.", timeLimit: 360 },
      ace: { name: "Ace", blurb: "Four big cells, heavy snow, violent gusts, tight checkpoints.", timeLimit: 300 },
    },
    objectives: () => [
      "Fly through every checkpoint in order",
      "Keep the airframe in one piece: avoid the storm cells",
      "Get out of the storm inside the par time",
    ],
    failText: { ...COMMON_FAIL, quit: "Turned back", storm: "Lost to the storm" },
  },
};

/** Extreme Weather Survival: airframe damage per lightning strike (%). */
export const STORM_HOW: Record<ChallengeDifficulty, { damage: number }> = { cadet: { damage: 20 }, pilot: { damage: 25 }, ace: { damage: 30 } };

/** Search & Rescue: a pass finds a survivor within `radius` m, under `agl` m above the site and `speed` km/h. */
export const RESCUE_HOW: Record<ChallengeDifficulty, { radius: number; agl: number; speed: number }> = {
  cadet: { radius: 450, agl: 400, speed: 520 },
  pilot: { radius: 320, agl: 300, speed: 450 },
  ace: { radius: 230, agl: 220, speed: 400 },
};

export const isChallengeKind = (v: unknown): v is ChallengeKind => typeof v === "string" && (CHALLENGE_KINDS as string[]).includes(v);
export const isChallengeDifficulty = (v: unknown): v is ChallengeDifficulty => typeof v === "string" && (CHALLENGE_DIFFICULTIES as string[]).includes(v);
export const isVariant = (k: ChallengeKind, v: unknown): v is string => typeof v === "string" && CHALLENGES[k].variants.some((x) => x.id === v);
export const challengeKey = (k: string, v: string, d: string) => `${k}:${v}:${d}`;
/** Save keys look like "airshow:phewa:cadet". */
export const CHALLENGE_KEY_RE = /^[a-z]{2,16}:[a-z0-9]{2,16}:(cadet|pilot|ace)$/;

export function challengeMedal(score: number): Medal | null {
  return score >= MEDAL_AT.gold ? "gold" : score >= MEDAL_AT.silver ? "silver" : score >= MEDAL_AT.bronze ? "bronze" : null;
}

export function variantOf(k: ChallengeKind, id: string): ChallengeVariant {
  return CHALLENGES[k].variants.find((v) => v.id === id) ?? CHALLENGES[k].variants[0];
}

/** The next attempt to suggest after this one: the next difficulty, then the next variant. */
export function nextChallenge(k: ChallengeKind, v: string, d: ChallengeDifficulty, passed: boolean): { variant: string; difficulty: ChallengeDifficulty } | null {
  const vs = CHALLENGES[k].variants;
  const di = CHALLENGE_DIFFICULTIES.indexOf(d);
  if (!passed) return null;
  if (di < CHALLENGE_DIFFICULTIES.length - 1) return { variant: v, difficulty: CHALLENGE_DIFFICULTIES[di + 1] };
  const vi = vs.findIndex((x) => x.id === v);
  return vi >= 0 && vi < vs.length - 1 ? { variant: vs[vi + 1].id, difficulty: "cadet" } : null;
}

export interface ScorePart { label: string; points: number; max: number; detail: string }

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
