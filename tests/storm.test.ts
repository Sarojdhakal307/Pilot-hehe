import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones } from "../src/game/world/world";
import { CHALLENGES, CHALLENGE_DIFFICULTIES, CHALLENGE_KEY_RE, challengeKey } from "../src/game/challenge/defs";
import { STORM_LEVEL, STORM_ROUTES, cellDepth, cellLegs, planStorm, scoreStorm, strikeChance } from "../src/game/challenge/storm";

describe("extreme weather rules", () => {
  it("scores 10,000 for every checkpoint, no strikes and par; less otherwise", () => {
    expect(scoreStorm({ checks: 4, total: 4, damage: 0, strikes: 0, time: 100 }, 100).total).toBe(10_000);
    expect(scoreStorm({ checks: 4, total: 4, damage: 50, strikes: 2, time: 100 }, 100).total).toBe(8500);
    expect(scoreStorm({ checks: 4, total: 4, damage: 0, strikes: 0, time: 150 }, 100).total).toBe(9000);
    // an unfinished run keeps only its checkpoints
    expect(scoreStorm({ checks: 2, total: 4, damage: 0, strikes: 0, time: null }, 100).total).toBe(2500);
  });
  it("cells are deepest at the centre and end a quarter of a radius outside", () => {
    expect(cellDepth(0, 1000)).toBe(1);
    expect(cellDepth(1250, 1000)).toBe(0);
    expect(cellDepth(1000, 1000)).toBeGreaterThan(0);
    expect(cellDepth(2000, 1000)).toBe(0);
  });
  it("spreads cells over different legs", () => {
    expect(cellLegs(4, 2)).toEqual([1, 3]);
    expect(cellLegs(4, 4)).toEqual([0, 1, 2, 3]);
    expect(new Set(cellLegs(4, 3)).size).toBe(3);
    expect(cellLegs(2, 5)).toEqual([0, 1]);
  });
  it("a straight pass through a cell's middle costs about one strike on Cadet, two on Pilot, more than enough to lose the jet on Ace", () => {
    // expected strikes crossing the middle of a cell at 600 km/h
    const strikes = (d: "cadet" | "pilot" | "ace", r: number) => {
      let n = 0;
      for (let x = -1.3 * r; x <= 1.3 * r; x += 10) n += strikeChance(STORM_LEVEL[d], cellDepth(Math.abs(x), r), 10 / (600 / 3.6));
      return n;
    };
    expect(strikes("cadet", STORM_LEVEL.cadet.cellRadius)).toBeLessThan(1);
    expect(strikes("pilot", STORM_LEVEL.pilot.cellRadius) * STORM_LEVEL.pilot.strikeDamage).toBeLessThan(60);
    expect(strikes("ace", STORM_LEVEL.ace.cellRadius)).toBeGreaterThan(strikes("pilot", STORM_LEVEL.pilot.cellRadius) * 1.5);
  });
  it("each level is harder than the one before", () => {
    for (let i = 1; i < CHALLENGE_DIFFICULTIES.length; i++) {
      const a = STORM_LEVEL[CHALLENGE_DIFFICULTIES[i - 1]], b = STORM_LEVEL[CHALLENGE_DIFFICULTIES[i]];
      expect(b.cells).toBeGreaterThanOrEqual(a.cells);
      expect(b.strikeRate).toBeGreaterThan(a.strikeRate);
      expect(b.strikeDamage).toBeGreaterThan(a.strikeDamage);
      expect(b.gust).toBeGreaterThan(a.gust);
      expect(b.reach).toBeLessThan(a.reach);
    }
  });
  it("is listed with a save key for every route and level", () => {
    const def = CHALLENGES.storm;
    expect(def.variants.map((v) => v.id).sort()).toEqual(Object.keys(STORM_ROUTES).sort());
    for (const v of def.variants) for (const d of CHALLENGE_DIFFICULTIES) expect(CHALLENGE_KEY_RE.test(challengeKey("storm", v.id, d))).toBe(true);
  });
});

describe("extreme weather over the real terrain", () => {
  const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
  const data = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));
  applyFlatZones(data.header, data.heights, runwayZones(data.header));
  const hf = new HeightField(data.header, data.heights, data.water, runwayZones(data.header));

  it("the straight line between checkpoints clears the ground by 200 m, and no leg is steeper than 20°", () => {
    for (const id of Object.keys(STORM_ROUTES)) {
      const p = planStorm(hf, id, "pilot");
      const pts = [p.start, ...p.checks];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], len = Math.hypot(b.x - a.x, b.z - a.z);
        let clr = Infinity;
        for (let s = 0; s <= len; s += 50) {
          const t = s / len;
          clr = Math.min(clr, a.y + (b.y - a.y) * t - hf.heightAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t));
        }
        expect(clr, `${id} leg ${i}`).toBeGreaterThan(200);
        expect(Math.abs(b.y - a.y) / len, `${id} leg ${i} slope`).toBeLessThan(Math.tan((20 * Math.PI) / 180));
      }
    }
  });
  it("no checkpoint sits inside a storm cell, and each cell leaves room to pass", () => {
    for (const id of Object.keys(STORM_ROUTES)) for (const d of CHALLENGE_DIFFICULTIES) {
      const p = planStorm(hf, id, d);
      expect(p.cells.length).toBe(Math.min(STORM_LEVEL[d].cells, p.checks.length));
      for (const c of p.cells) {
        expect(c.r).toBeGreaterThan(400);
        for (const ck of [p.start, ...p.checks]) expect(cellDepth(Math.hypot(ck.x - c.x, ck.z - c.z), c.r), `${id} ${d}`).toBe(0);
      }
    }
  });
  it("par fits well inside the time limit", () => {
    for (const id of Object.keys(STORM_ROUTES)) for (const d of CHALLENGE_DIFFICULTIES) {
      const p = planStorm(hf, id, d);
      expect(p.par).toBeGreaterThan(60);
      expect(p.par, `${id} ${d}`).toBeLessThan(CHALLENGES.storm.levels[d].timeLimit * 0.6);
    }
  });
});
