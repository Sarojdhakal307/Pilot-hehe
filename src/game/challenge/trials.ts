// Sky Trials rules: a course of race gates, each with a trial to meet as you pass it (fast, slow
// and dirty, upside down, knife edge, dead centre, climbing), and a par time. Pure TypeScript.
import type { CourseId } from "../race/courses";
import { airDensity } from "../physics/aero";
import { CHALLENGE_MAX, clamp01, type ChallengeDifficulty, type ScorePart } from "./defs";

export type TrialKind = "speed" | "slow" | "inverted" | "knife" | "centre" | "climb" | "free";

/** What the jet was doing as it crossed the gate. */
export interface GatePass {
  /** km/h */
  speed: number;
  gearDown: boolean;
  /** degrees */
  roll: number;
  pitch: number;
  /** Metres from the gate centre. */
  offset: number;
}

export interface Trial {
  kind: TrialKind;
  /** The threshold: km/h for speed and slow, degrees for knife and climb, metres for centre. */
  value: number;
}

export const TRIAL_ROUTES: Record<string, CourseId> = { phewa: "phewa", kaligandaki: "kaligandaki", khumbu: "khumbu" };

/** Each difficulty's trials, handed out to the gates in turn; "free" gates only need flying through. */
export const TRIAL_SETS: Record<ChallengeDifficulty, Trial[]> = {
  cadet: [{ kind: "free", value: 0 }, { kind: "speed", value: 650 }, { kind: "free", value: 0 }, { kind: "centre", value: 45 }, { kind: "free", value: 0 }, { kind: "slow", value: 450 }],
  pilot: [{ kind: "speed", value: 750 }, { kind: "centre", value: 35 }, { kind: "slow", value: 420 }, { kind: "knife", value: 60 }, { kind: "climb", value: 12 }],
  ace: [{ kind: "speed", value: 850 }, { kind: "inverted", value: 150 }, { kind: "slow", value: 400 }, { kind: "knife", value: 75 }, { kind: "centre", value: 25 }, { kind: "climb", value: 18 }],
};

export function trialsFor(gates: number, d: ChallengeDifficulty): Trial[] {
  const set = TRIAL_SETS[d];
  return Array.from({ length: gates }, (_, i) => set[i % set.length]);
}

export interface WingLike { mass: number; wingArea: number; clMax: number; clAlpha: number; alphaStall: number }

/** Stall speed (km/h) at the fly-by-wire's angle-of-attack limit, at a height. */
export function stallKmh(w: WingLike, alt: number): number {
  const cl = Math.min(w.clMax, w.clAlpha * w.alphaStall * 0.85);
  return Math.sqrt((2 * w.mass * 9.81) / (airDensity(alt) * w.wingArea * cl)) * 3.6;
}

/** Swaps slow gates the jet can't fly at that height (the limit under 1.15 × stall) for a bullseye. */
export function fitTrials(trials: Trial[], gateAlts: number[], w: WingLike): Trial[] {
  return trials.map((t, i) => (t.kind === "slow" && t.value < stallKmh(w, gateAlts[i]) * 1.15 ? { kind: "centre", value: 40 } : t));
}

export const TRIAL_NAME: Record<TrialKind, string> = {
  speed: "Speed gate", slow: "Slow and dirty", inverted: "Inverted gate", knife: "Knife-edge gate", centre: "Bullseye", climb: "Climbing gate", free: "Gate",
};

/** The HUD's one-line instruction for a trial. */
export function trialHow(t: Trial, mph: boolean): string {
  const sp = (v: number) => (mph ? `${Math.round(v * 0.621)} mph` : `${v} km/h`);
  switch (t.kind) {
    case "speed": return `Faster than ${sp(t.value)}`;
    case "slow": return `Gear down, slower than ${sp(t.value)}`;
    case "inverted": return "Upside down through the ring";
    case "knife": return `Banked past ${t.value}°`;
    case "centre": return `Within ${t.value} m of the centre`;
    case "climb": return `Climbing at ${t.value}° or more`;
    default: return "Fly through";
  }
}

/** 0..1: how well a pass met its trial (0 = not met). A met trial scores at least 0.6. */
export function judgePass(t: Trial, p: GatePass): number {
  const ar = Math.abs(p.roll);
  switch (t.kind) {
    case "speed": return p.speed >= t.value ? 0.6 + 0.4 * clamp01((p.speed - t.value) / 150) : 0;
    case "slow": return p.gearDown && p.speed <= t.value ? 0.6 + 0.4 * clamp01((t.value - p.speed) / 80) : 0;
    case "inverted": return ar >= t.value ? 0.6 + 0.4 * clamp01((ar - t.value) / (180 - t.value)) : 0;
    case "knife": return ar >= t.value && ar <= 180 - t.value / 2 ? 0.6 + 0.4 * clamp01(1 - Math.abs(ar - 90) / 30) : 0;
    case "centre": return p.offset <= t.value ? 0.6 + 0.4 * clamp01(1 - p.offset / t.value) : 0;
    case "climb": return p.pitch >= t.value ? 0.6 + 0.4 * clamp01((p.pitch - t.value) / 15) : 0;
    default: return 1;
  }
}

export interface TrialsTally {
  /** Per gate: quality of the pass (null while not passed). */
  passes: Array<number | null>;
  /** Seconds to the finish (null if not finished). */
  time: number | null;
}

/** Gates 7,000 (each gate: 30% for passing it, 70% for its trial), time 3,000 (full at par, none at twice par). */
export function scoreTrials(trials: Trial[], t: TrialsTally, par: number): { total: number; parts: ScorePart[] } {
  const n = trials.length;
  let gatePts = 0;
  const parts: ScorePart[] = [];
  const byKind = new Map<TrialKind, { pts: number; max: number; met: number; of: number }>();
  trials.forEach((tr, i) => {
    const each = Math.round((7000 * (i + 1)) / n) - Math.round((7000 * i) / n);
    const q = t.passes[i];
    const pts = q === null ? 0 : Math.round(each * (tr.kind === "free" ? 1 : 0.3 + 0.7 * q));
    gatePts += pts;
    const k = byKind.get(tr.kind) ?? { pts: 0, max: 0, met: 0, of: 0 };
    k.pts += pts; k.max += each; k.of++; if (q !== null && (tr.kind === "free" || q > 0)) k.met++;
    byKind.set(tr.kind, k);
  });
  for (const [kind, k] of byKind) parts.push({ label: TRIAL_NAME[kind] + (kind === "free" ? "s" : ""), points: k.pts, max: k.max, detail: `${k.met}/${k.of} ${kind === "free" ? "flown" : "met"}` });
  const timePts = t.time === null ? 0 : Math.round(3000 * clamp01(1 - (t.time - par) / par));
  parts.push({ label: "Time", points: timePts, max: 3000, detail: t.time === null ? "not finished" : `${t.time.toFixed(1)} s, par ${Math.round(par)} s` });
  return { total: Math.min(CHALLENGE_MAX, gatePts + timePts), parts };
}
