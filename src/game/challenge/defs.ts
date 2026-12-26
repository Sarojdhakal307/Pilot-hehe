// Phase 10 challenges: the shared catalogue. Each challenge kind has variants (where it is
// flown), three difficulties, a briefing and medals out of 10,000. Pure data: no DOM, no Three.
import { MEDAL_AT, type Medal } from "../landing/landing";
import type { FlagName } from "../flags";

export type ChallengeKind = "airshow" | "formation" | "trials";
export const CHALLENGE_KINDS: ChallengeKind[] = ["airshow", "formation", "trials"];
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
