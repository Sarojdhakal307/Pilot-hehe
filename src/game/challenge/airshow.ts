// Aerobatic Airshow rules: venues, the manoeuvre sequences, a judge that recognises manoeuvres
// from the jet's body rates and attitude, and the score. Pure: the engine feeds it samples.
import { CHALLENGE_MAX, clamp01, type ChallengeDifficulty, type ScorePart } from "./defs";

export type ManeuverId = "roll" | "loop" | "knife" | "inverted" | "immelmann" | "splits";

export const MANEUVER_NAME: Record<ManeuverId, string> = {
  roll: "Aileron roll", loop: "Loop", knife: "Knife edge", inverted: "Inverted pass", immelmann: "Immelmann", splits: "Split-S",
};

export const SEQUENCE: Record<ChallengeDifficulty, ManeuverId[]> = {
  cadet: ["roll", "loop", "knife", "inverted"],
  pilot: ["roll", "loop", "knife", "immelmann", "inverted"],
  ace: ["roll", "loop", "immelmann", "splits", "knife", "inverted"],
};

export interface AirshowVenue {
  id: string;
  /** A place the show centre sits over (PLACES id), nudged by dx/dz metres. */
  place: string;
  dx: number;
  dz: number;
  /** Display height above the highest ground in and around the box (m). */
  showHeight: number;
}

export const VENUES: Record<string, AirshowVenue> = {
  phewa: { id: "phewa", place: "phewa", dx: 0, dz: 300, showHeight: 650 },
  valley: { id: "valley", place: "kathmandu", dx: 0, dz: 0, showHeight: 600 },
  everest: { id: "everest", place: "everest", dx: 0, dz: 0, showHeight: 700 },
};

export interface AirshowLevel {
  /** Display box radius (m), and the show floor above the ground (m). */
  box: number;
  floor: number;
  /** Judging tolerance: larger is kinder. */
  tol: number;
  /** Fixed order (else any order). */
  ordered: boolean;
  /** Points kept for a manoeuvre flown outside the box. */
  outside: number;
  /** Seconds to hold the knife edge and the inverted pass. */
  knife: number;
  inverted: number;
}

export const AIRSHOW_LEVEL: Record<ChallengeDifficulty, AirshowLevel> = {
  cadet: { box: 2600, floor: 150, tol: 1.4, ordered: false, outside: 0.75, knife: 2.5, inverted: 3 },
  pilot: { box: 2000, floor: 200, tol: 1, ordered: true, outside: 0.5, knife: 3, inverted: 4 },
  ace: { box: 1600, floor: 250, tol: 0.7, ordered: true, outside: 0.5, knife: 3, inverted: 4 },
};

/** One frame of the jet as the judge sees it. Rates are body rates (rad/s); angles in degrees. */
export interface ShowSample {
  pitchRate: number;
  rollRate: number;
  roll: number;
  pitch: number;
  heading: number;
  alt: number;
  x: number;
  z: number;
}

export interface FlownManeuver {
  id: ManeuverId;
  /** 0..1 */
  quality: number;
  inBox: boolean;
  /** For the results screen: what the judges saw. */
  detail: string;
}

export interface JudgeEvent {
  m: FlownManeuver;
  /** It counted (the next one in order, or a better repeat). */
  counted: boolean;
  /** Why not, when it didn't. */
  reason?: string;
}

interface Snap { hdg: number; alt: number; x: number; z: number; t: number }

const D2R = Math.PI / 180;
const TAU = Math.PI * 2;

/** Smallest difference between two headings (degrees, 0..180). */
export function hdgDiff(a: number, b: number): number {
  const d = (((a - b) % 360) + 540) % 360 - 180;
  return Math.abs(d);
}

/** Recognises manoeuvres from a stream of samples and keeps the best of each. */
export class AirshowJudge {
  readonly level: AirshowLevel;
  readonly seq: ManeuverId[];
  readonly flown = new Map<ManeuverId, FlownManeuver>();
  cx = 0;
  cz = 0;
  private t = 0;
  // aileron roll
  private roll: Snap | null = null;
  private rollAcc = 0;
  private rollPitch = 0;
  private rollQuiet = 0;
  // loop (and the first half of an Immelmann)
  private loop: Snap | null = null;
  private loopAcc = 0;
  private loopRoll = 0;
  private loopQuiet = 0;
  private imm: { s: Snap; pitch: number } | null = null;
  private splits: { s: Snap; pitch: number } | null = null;
  // holds
  private inv: Snap | null = null;
  private invT = 0;
  private invDone = false;
  private invDrift = 0;
  private knife: Snap | null = null;
  private knifeT = 0;
  private knifeDone = false;

  constructor(readonly difficulty: ChallengeDifficulty) {
    this.level = AIRSHOW_LEVEL[difficulty];
    this.seq = SEQUENCE[difficulty];
  }

  /** The manoeuvre the judges want next (ordered shows), or null in a free show / when done. */
  next(): ManeuverId | null {
    if (!this.level.ordered) return null;
    return this.seq.find((id) => !this.flown.has(id)) ?? null;
  }

  get complete(): boolean {
    return this.seq.every((id) => this.flown.has(id));
  }

  private snap(s: ShowSample): Snap {
    return { hdg: s.heading, alt: s.alt, x: s.x, z: s.z, t: this.t };
  }

  private inBox(a: Snap): boolean {
    return Math.hypot(a.x - this.cx, a.z - this.cz) <= this.level.box;
  }

  /** Quality from errors over tolerances (each error at its tolerance halves that criterion's score). */
  private q(...pairs: Array<[number, number]>): number {
    let s = 0;
    for (const [err, tol] of pairs) s += clamp01(1 - err / (tol * 2 * this.level.tol));
    return s / pairs.length;
  }

  private accept(m: FlownManeuver): JudgeEvent {
    if (!this.seq.includes(m.id)) return { m, counted: false, reason: "Not in this show" };
    const want = this.next();
    if (this.level.ordered && want !== m.id) {
      if (this.flown.has(m.id)) return { m, counted: false, reason: "Already flown" };
      return { m, counted: false, reason: want ? `Next is the ${MANEUVER_NAME[want].toLowerCase()}` : "Show complete" };
    }
    const prev = this.flown.get(m.id);
    if (prev && prev.quality * (prev.inBox ? 1 : this.level.outside) >= m.quality * (m.inBox ? 1 : this.level.outside)) {
      return { m, counted: false, reason: "Not better than before" };
    }
    this.flown.set(m.id, m);
    return { m, counted: true };
  }

  feed(s: ShowSample, dt: number): JudgeEvent | null {
    this.t += dt;
    const ar = Math.abs(s.roll), ap = Math.abs(s.pitch);
    const level = ap < 25, upright = ar < 38;
    let out: FlownManeuver | null = null;

    // --- loop: wings level, keep pulling all the way round
    if (!this.loop && s.pitchRate > 0.25 && ar < 35) {
      this.loop = this.snap(s);
      this.loopAcc = 0;
      this.loopRoll = 0;
      this.loopQuiet = 0;
    }
    if (this.loop) {
      this.loopAcc += s.pitchRate * dt;
      this.loopRoll += s.rollRate * dt;
      this.loopQuiet = s.pitchRate < 0.12 ? this.loopQuiet + dt : 0;
      if (!this.imm && this.loopAcc > 150 * D2R && ar > 120) this.imm = { s: this.loop, pitch: this.loopAcc };
      if (this.loopAcc > 300 * D2R && level && upright && Math.abs(this.loopRoll) < 70 * D2R) {
        const a = this.loop, he = hdgDiff(s.heading, a.hdg), ae = Math.abs(s.alt - a.alt);
        out = { id: "loop", quality: this.q([he, 15], [ae, 100]), inBox: this.inBox(a), detail: `${Math.round(he)}° off heading, ${Math.round(ae)} m off height` };
        this.loop = null;
        this.imm = null;
        this.splits = null;
      } else if (this.loopQuiet > 0.8 || this.loopAcc > 430 * D2R || this.t - this.loop.t > 40) this.loop = null;
    }

    // --- Immelmann: half a loop up, then half a roll to upright, the other way
    if (!out && this.imm) {
      if (this.imm.s !== this.loop) this.imm.pitch += s.pitchRate * dt; // the loop tracker let go: keep counting here
      else this.imm.pitch = this.loopAcc;
      if (this.imm.pitch > 235 * D2R || this.t - this.imm.s.t > 30) this.imm = null;
      else if (this.imm.pitch > 150 * D2R && upright && level) {
        const a = this.imm.s, rev = 180 - hdgDiff(s.heading, a.hdg), gain = s.alt - a.alt;
        if (rev < 50 && gain > 100) {
          out = { id: "immelmann", quality: this.q([rev, 15], [ap, 10]), inBox: this.inBox(a), detail: `${Math.round(rev)}° off reverse, ${Math.round(gain)} m gained` };
          this.loop = null;
        }
        this.imm = null;
      }
    }

    // --- split-S: roll inverted, then pull through half a loop down
    if (!out) {
      const inverted = ar > 140 && ap < 22;
      if (inverted && (!this.splits || this.splits.pitch < 0.35)) this.splits = { s: this.snap(s), pitch: this.splits?.pitch ?? 0 };
      if (this.splits) {
        this.splits.pitch += s.pitchRate * dt;
        if (this.splits.pitch > 235 * D2R || this.t - this.splits.s.t > 20) this.splits = null;
        else if (this.splits.pitch > 150 * D2R && upright && level) {
          const a = this.splits.s, rev = 180 - hdgDiff(s.heading, a.hdg), loss = a.alt - s.alt;
          if (rev < 50 && loss > 100) out = { id: "splits", quality: this.q([rev, 15], [ap, 10]), inBox: this.inBox(a), detail: `${Math.round(rev)}° off reverse, ${Math.round(loss)} m lost` };
          this.splits = null;
        }
      }
    }

    // --- aileron roll: a full turn about the nose, without pitching
    if (!this.roll && Math.abs(s.rollRate) > 0.35) {
      this.roll = this.snap(s);
      this.rollAcc = 0;
      this.rollPitch = 0;
    }
    if (this.roll) {
      this.rollAcc += s.rollRate * dt;
      this.rollPitch += s.pitchRate * dt;
      this.rollQuiet = Math.abs(s.rollRate) < 0.35 ? this.rollQuiet + dt : 0;
      if (Math.abs(this.rollAcc) > TAU * 0.95 && ar < 30) {
        const a = this.roll, he = hdgDiff(s.heading, a.hdg), ae = Math.abs(s.alt - a.alt);
        if (!out && Math.abs(this.rollPitch) < 50 * D2R) out = { id: "roll", quality: this.q([he, 12], [ae, 60]), inBox: this.inBox(a), detail: `${Math.round(he)}° off heading, ${Math.round(ae)} m off height` };
        this.roll = null;
      } else if (this.rollQuiet > 0.5 || this.t - this.roll.t > 12) this.roll = null;
    }

    // --- inverted pass: upside down, level, held
    if (ar > 150 && ap < 20 && Math.abs(s.pitchRate) < 0.15) {
      if (!this.inv) { this.inv = this.snap(s); this.invT = 0; this.invDone = false; this.invDrift = 0; }
      this.invT += dt;
      this.invDrift = Math.max(this.invDrift, Math.abs(s.alt - this.inv.alt));
      if (!out && !this.invDone && this.invT >= this.level.inverted) {
        this.invDone = true;
        const he = hdgDiff(s.heading, this.inv.hdg);
        out = { id: "inverted", quality: this.q([this.invDrift, 40], [he, 12]), inBox: this.inBox(this.inv), detail: `${Math.round(this.invDrift)} m height change, ${Math.round(he)}° heading drift` };
      }
    } else this.inv = null;

    // --- knife edge: wings vertical, held (a little height loss is fine)
    if (ar > 70 && ar < 110 && ap < 25 && Math.abs(s.pitchRate) < 0.3) {
      if (!this.knife) { this.knife = this.snap(s); this.knifeT = 0; this.knifeDone = false; }
      this.knifeT += dt;
      if (!out && !this.knifeDone && this.knifeT >= this.level.knife) {
        this.knifeDone = true;
        const loss = Math.max(0, this.knife.alt - s.alt - 40), he = hdgDiff(s.heading, this.knife.hdg);
        out = { id: "knife", quality: this.q([loss, 90], [Math.max(0, he - 20), 25]), inBox: this.inBox(this.knife), detail: `${Math.round(this.knife.alt - s.alt)} m height lost, ${Math.round(he)}° turned` };
      }
    } else this.knife = null;

    return out ? this.accept(out) : null;
  }
}

export interface AirshowScore { total: number; parts: ScorePart[] }

/** Manoeuvres 8,000, finishing early 1,000, staying above the floor 1,000. */
export function scoreAirshow(j: AirshowJudge, timeLeft: number, timeLimit: number, floorBreaks: number): AirshowScore {
  const n = j.seq.length;
  const parts: ScorePart[] = [];
  let total = 0;
  j.seq.forEach((id, i) => {
    const each = Math.round((8000 * (i + 1)) / n) - Math.round((8000 * i) / n);
    const m = j.flown.get(id);
    const pts = m ? Math.round(each * (0.35 + 0.65 * m.quality) * (m.inBox ? 1 : j.level.outside)) : 0;
    total += pts;
    parts.push({ label: MANEUVER_NAME[id], points: pts, max: each, detail: m ? `${m.detail}${m.inBox ? "" : " · outside the box"}` : "not flown" });
  });
  if (j.flown.size > 0) {
    const flow = j.complete ? Math.round(1000 * clamp01((timeLeft / timeLimit) * 2.5)) : 0;
    parts.push({ label: "Pace", points: flow, max: 1000, detail: j.complete ? `${Math.round(timeLeft)} s to spare` : "show not finished" });
    const disc = Math.max(0, 1000 - floorBreaks * 350);
    parts.push({ label: "Show floor", points: disc, max: 1000, detail: floorBreaks ? `below the floor ${floorBreaks}×` : "never below the floor" });
    total += flow + disc;
  }
  return { total: Math.min(CHALLENGE_MAX, Math.max(0, total)), parts };
}
