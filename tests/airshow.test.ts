import { describe, expect, it } from "vitest";
import { Aircraft } from "../src/game/physics/flight";
import { HeightField } from "../src/game/terrain/heightfield";
import { AirshowJudge, SEQUENCE, hdgDiff, scoreAirshow, type JudgeEvent, type ManeuverId } from "../src/game/challenge/airshow";
import { challengeMedal, type ChallengeDifficulty } from "../src/game/challenge/defs";
import { defaultSettings } from "../src/game/settings";
import { freshSave, parseSave, recordFlight } from "../src/game/storage/storage";
import { flightXp } from "../src/game/progression/xp";
import type { FlightRecord } from "../src/game/types";

function flatField(level = 50): HeightField {
  const cols = 64, rows = 64;
  const header = { cols, rows, cell: 2000, minX: -64000, minZ: -64000, lonW: 80, latN: 30, dLon: 0.01, dLat: 0.01, compression: 3 };
  return new HeightField(header, new Float32Array(cols * rows).fill(level), new Uint8Array(cols * rows));
}

const DT = 1 / 120;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
type Ctl = { pitch: number; roll: number; throttle?: number; ab?: boolean };

/** Flies a scripted pilot against the real flight model and returns what the judge saw. */
function fly(d: ChallengeDifficulty, script: (ac: Aircraft, t: number) => Ctl | null, maxT = 60, ac = new Aircraft()) {
  const hf = flatField();
  const j = new AirshowJudge(d);
  const events: JudgeEvent[] = [];
  let t = 0;
  while (t < maxT) {
    const c = script(ac, t);
    if (!c) break;
    const r = ac.step(DT, { pitch: c.pitch, roll: c.roll, yaw: 0, throttle: c.throttle ?? 1, afterburner: c.ab ?? true }, hf, false);
    expect(r).not.toBe("crash");
    const e = j.feed({ pitchRate: ac.rates.x, rollRate: ac.rates.z, roll: ac.rollDeg(), pitch: ac.pitchDeg(), heading: ac.headingDeg(), alt: ac.pos.y, x: ac.pos.x, z: ac.pos.z }, DT);
    if (e) events.push(e);
    t += DT;
  }
  return { j, events, ac };
}

function start(speed = 230, alt = 3000): Aircraft {
  const ac = new Aircraft();
  ac.reset(0, alt, 0, 0, speed, false);
  return ac;
}

/** Holds the wings at a bank angle and the vertical speed near zero (a simple autopilot). */
function hold(ac: Aircraft, bank: number, push = false): Ctl {
  const r = ac.rollDeg();
  let e = bank - r;
  if (e > 180) e -= 360;
  if (e < -180) e += 360;
  const vs = ac.vel.y;
  const inv = Math.abs(r) > 90;
  const pitch = clamp(-vs * 0.012 * (inv ? -1 : 1) + (push ? -0.08 : 0) - ac.rates.x * 0.8, -1, 1);
  return { roll: clamp(e * 0.03, -1, 1), pitch };
}

const ids = (ev: JudgeEvent[]) => ev.filter((e) => e.counted).map((e) => e.m.id);

describe("airshow judge, flown with the real flight model", () => {
  it("recognises an aileron roll, and only that", () => {
    const { events } = fly("cadet", (ac, t) => (t < 0.4 ? hold(ac, 0) : t < 4 ? { roll: Math.abs(ac.rollDeg()) < 20 && t > 2 ? 0 : 1, pitch: 0.04 } : t < 7 ? hold(ac, 0) : null), 8, start());
    expect(ids(events)).toEqual(["roll"]);
    expect(events[0].m.quality).toBeGreaterThan(0.4);
  });

  it("recognises a loop (full back stick until level again)", () => {
    let pulled = 0;
    const { events } = fly("cadet", (ac, t) => {
      if (events0(t)) return hold(ac, 0);
      pulled += ac.rates.x * DT;
      return pulled < 5.8 ? { pitch: 1, roll: 0 } : hold(ac, 0);
    }, 40, start(250));
    expect(ids(events)).toEqual(["loop"]);
    expect(events[0].m.quality).toBeGreaterThan(0.3);
  });

  it("recognises a knife edge and an inverted pass", () => {
    const k = fly("cadet", (ac, t) => (t < 8 ? hold(ac, 90) : null), 8, start());
    expect(ids(k.events)).toContain("knife");
    const i = fly("cadet", (ac, t) => (t < 9 ? hold(ac, 180, true) : null), 9, start());
    expect(ids(i.events)).toContain("inverted");
    const inv = i.events.find((e) => e.m.id === "inverted")!;
    expect(inv.m.quality).toBeGreaterThan(0.3);
  });

  it("recognises an Immelmann: half a loop up, half a roll, the other way", () => {
    let phase = 0;
    const { events, ac } = fly("pilot", (ac, t) => {
      if (t < 0.3) return hold(ac, 0);
      if (phase === 0) {
        // pull over the top until the nose is back near the horizon, inverted, going the other way
        if (Math.abs(ac.rollDeg()) > 150 && ac.pitchDeg() < 12 && hdgDiff(ac.headingDeg(), 0) > 150) phase = 1;
        return { pitch: 1, roll: 0 };
      }
      if (phase === 1) {
        if (Math.abs(ac.rollDeg()) < 15) phase = 2;
        return { pitch: 0, roll: 1 };
      }
      return hold(ac, 0);
    }, 30, start(260));
    // in an ordered show the Immelmann only counts after the roll, loop and knife edge, so check what was seen
    expect(events.map((e) => e.m.id)).toContain("immelmann");
    expect(events.map((e) => e.m.id)).not.toContain("loop");
    expect(hdgDiff(ac.headingDeg(), 0)).toBeGreaterThan(130);
  });

  it("recognises a split-S: roll inverted, pull through, lose height", () => {
    let phase = 0;
    const { events } = fly("ace", (ac, t) => {
      if (phase === 0) {
        if (Math.abs(ac.rollDeg()) > 170 || t > 4) phase = 1;
        return hold(ac, 180, true);
      }
      if (phase === 1) {
        if (Math.abs(ac.rollDeg()) < 30 && Math.abs(ac.pitchDeg()) < 15 && t > 4) phase = 2;
        return { pitch: 1, roll: 0, throttle: 0.4, ab: false };
      }
      return hold(ac, 0);
    }, 30, start(200, 4000));
    expect(events.map((e) => e.m.id)).toContain("splits");
    expect(events.map((e) => e.m.id)).not.toContain("loop");
  });
});

// the loop test levels for a moment first
function events0(t: number) { return t < 0.3; }

describe("airshow order and scoring", () => {
  const m = (id: ManeuverId, quality = 1, inBox = true) => ({ id, quality, inBox, detail: "" });
  it("an ordered show only counts the next manoeuvre", () => {
    const j = new AirshowJudge("pilot");
    const acc = (id: ManeuverId) => (j as unknown as { accept(x: ReturnType<typeof m>): JudgeEvent }).accept(m(id));
    expect(acc("loop").counted).toBe(false);
    expect(acc("roll").counted).toBe(true);
    expect(acc("loop").counted).toBe(true);
    expect(j.next()).toBe("knife");
  });
  it("a free show takes any order and keeps the better repeat", () => {
    const j = new AirshowJudge("cadet");
    const acc = (id: ManeuverId, q: number) => (j as unknown as { accept(x: ReturnType<typeof m>): JudgeEvent }).accept(m(id, q));
    expect(acc("inverted", 0.5).counted).toBe(true);
    expect(acc("inverted", 0.4).counted).toBe(false);
    expect(acc("inverted", 0.9).counted).toBe(true);
    expect(j.next()).toBeNull();
  });
  it("scores out of 10,000 with medals reachable only for a complete, clean show", () => {
    for (const d of ["cadet", "pilot", "ace"] as const) {
      const j = new AirshowJudge(d);
      for (const id of SEQUENCE[d]) j.flown.set(id, m(id));
      const s = scoreAirshow(j, 200, 420, 0);
      expect(s.total).toBe(10_000);
      const half = new AirshowJudge(d);
      half.flown.set("roll", m("roll"));
      expect(scoreAirshow(half, 0, 420, 0).total).toBeLessThan(5000);
      expect(scoreAirshow(j, 200, 420, 2).total).toBe(9300);
    }
    expect(scoreAirshow(new AirshowJudge("cadet"), 0, 420, 0).total).toBe(0);
  });
});

describe("challenge records in the save", () => {
  const d = defaultSettings(false, false);
  const rec = (score: number, fail: string | null = null): FlightRecord => ({
    id: `r${score}`, date: 1, mode: "challenge", score, duration: 120, maxSpeed: 800, minAgl: 300, maxAgl: 3000, himals: [], outcome: fail ? "ended" : "completed",
    challenge: { kind: "airshow", variant: "phewa", difficulty: "cadet", score, medal: fail ? null : challengeMedal(score), fail, stats: [], parts: [] },
  });
  it("keeps the best per kind, variant and difficulty and never touches the high score", () => {
    let s = freshSave(d);
    const a = recordFlight(s, rec(7200), true);
    expect(a.newBest).toBe(true);
    s = a.data;
    expect(s.challengeBests).toEqual({ "airshow:phewa:cadet": 7200 });
    expect(s.stats.highScore).toBe(0);
    const b = recordFlight(s, rec(6000), true);
    expect(b.newBest).toBe(false);
    expect(b.data.challengeBests!["airshow:phewa:cadet"]).toBe(7200);
  });
  it("pays XP for a medal and a beaten best, nothing for a failure", () => {
    expect(flightXp(rec(9000), new Set()).items.map((i) => i.label)).toEqual(["Challenge flown", "Gold medal"]);
    expect(flightXp(rec(9000), new Set(), true).items.map((i) => i.label)).toContain("Personal best");
    expect(flightXp(rec(0, "crash"), new Set()).total).toBe(0);
  });
  it("drops malformed bests when loading", () => {
    const s = parseSave(d, JSON.stringify({ v: 3, challengeBests: { "airshow:phewa:cadet": 8000, "airshow:phewa:god": 1, "x:y": 5, "airshow:valley:ace": 1e9 } }));
    expect(s.challengeBests).toEqual({ "airshow:phewa:cadet": 8000, "airshow:valley:ace": 10_000 });
  });
});
