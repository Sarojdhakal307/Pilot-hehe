import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones } from "../src/game/world/world";
import { AIRCRAFT } from "../src/game/aircraft/catalog";
import { COURSES, buildCourse, gateIndexFor } from "../src/game/race/courses";
import { CHALLENGE_DIFFICULTIES } from "../src/game/challenge/defs";
import { TRIAL_ROUTES, fitTrials, judgePass, scoreTrials, stallKmh, trialsFor, type GatePass } from "../src/game/challenge/trials";
import { trialsPar } from "../src/game/challenge/trialsSession";

const pass = (o: Partial<GatePass>): GatePass => ({ speed: 600, gearDown: false, roll: 0, pitch: 0, offset: 50, ...o });

describe("sky trials judging", () => {
  it("meets or misses each kind of trial", () => {
    expect(judgePass({ kind: "speed", value: 750 }, pass({ speed: 800 }))).toBeGreaterThan(0.6);
    expect(judgePass({ kind: "speed", value: 750 }, pass({ speed: 700 }))).toBe(0);
    expect(judgePass({ kind: "slow", value: 420 }, pass({ speed: 400, gearDown: true }))).toBeGreaterThan(0.6);
    expect(judgePass({ kind: "slow", value: 420 }, pass({ speed: 400, gearDown: false }))).toBe(0);
    expect(judgePass({ kind: "inverted", value: 150 }, pass({ roll: -175 }))).toBeGreaterThan(0.9);
    expect(judgePass({ kind: "knife", value: 60 }, pass({ roll: 88 }))).toBeGreaterThan(0.9);
    expect(judgePass({ kind: "knife", value: 60 }, pass({ roll: 175 }))).toBe(0);
    expect(judgePass({ kind: "centre", value: 35 }, pass({ offset: 5 }))).toBeGreaterThan(0.9);
    expect(judgePass({ kind: "climb", value: 12 }, pass({ pitch: 8 }))).toBe(0);
    expect(judgePass({ kind: "free", value: 0 }, pass({}))).toBe(1);
  });
  it("scores 10,000 for every trial perfect at par, and less for a missed trial or a slow time", () => {
    const tr = trialsFor(7, "pilot");
    expect(scoreTrials(tr, { passes: tr.map(() => 1), time: 100 }, 100).total).toBe(10_000);
    const one = tr.map((_, i) => (i === 0 ? 0 : 1));
    expect(scoreTrials(tr, { passes: one, time: 100 }, 100).total).toBe(10_000 - 700);
    expect(scoreTrials(tr, { passes: tr.map(() => 1), time: 150 }, 100).total).toBe(8500);
    expect(scoreTrials(tr, { passes: tr.map(() => null), time: null }, 100).total).toBe(0);
  });
});

describe("sky trials over the real courses", () => {
  const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
  const data = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));
  applyFlatZones(data.header, data.heights, runwayZones(data.header));
  const hf = new HeightField(data.header, data.heights, data.water, runwayZones(data.header));
  it("every slow gate left after fitting can be flown by every aircraft, with a margin", () => {
    let swapped = 0;
    for (const [id, course] of Object.entries(TRIAL_ROUTES)) {
      const c = buildCourse(COURSES[course], hf, 1);
      const alts = Array.from({ length: c.total }, (_, k) => c.gates[gateIndexFor(c, k)].y);
      for (const d of CHALLENGE_DIFFICULTIES) for (const a of Object.values(AIRCRAFT)) {
        const raw = trialsFor(c.total, d);
        const fit = fitTrials(raw, alts, a.spec);
        fit.forEach((t, i) => { if (t.kind === "slow") expect(t.value, `${id} ${d} ${a.id} gate ${i}`).toBeGreaterThanOrEqual(stallKmh(a.spec, alts[i]) * 1.15); });
        swapped += fit.filter((t, i) => t !== raw[i]).length;
      }
      expect(trialsPar(c.length)).toBeGreaterThan(30);
    }
    expect(swapped).toBeGreaterThan(0); // the summit gate on the Khumbu run is too high for a slow pass
  });
});
