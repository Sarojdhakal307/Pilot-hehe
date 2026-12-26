import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones, runwaysWorld } from "../src/game/world/world";
import { AIRCRAFT } from "../src/game/aircraft/catalog";
import { CHALLENGES, CHALLENGE_DIFFICULTIES, CHALLENGE_KEY_RE, RESCUE_HOW, challengeKey } from "../src/game/challenge/defs";
import { RESCUE_AREAS, RESCUE_LEVEL, findsSurvivor, planRescue, rescuePar, scoreRescue, visitOrder } from "../src/game/challenge/rescue";
import { stallKmh } from "../src/game/challenge/trials";

describe("search and rescue rules", () => {
  it("finds a survivor only on a pass that is close, low and slow enough", () => {
    const lv = RESCUE_LEVEL.pilot;
    expect(findsSurvivor(lv, 300, 250, 420)).toBe(true);
    expect(findsSurvivor(lv, 340, 250, 420)).toBe(false);
    expect(findsSurvivor(lv, 300, 320, 420)).toBe(false);
    expect(findsSurvivor(lv, 300, 250, 480)).toBe(false);
  });
  it("each level is stricter than the one before and has more survivors", () => {
    for (let i = 1; i < CHALLENGE_DIFFICULTIES.length; i++) {
      const a = RESCUE_LEVEL[CHALLENGE_DIFFICULTIES[i - 1]], b = RESCUE_LEVEL[CHALLENGE_DIFFICULTIES[i]];
      expect(b.survivors).toBeGreaterThan(a.survivors);
      expect(b.radius).toBeLessThan(a.radius);
      expect(b.agl).toBeLessThan(a.agl);
      expect(b.speed).toBeLessThan(a.speed);
    }
    for (const d of CHALLENGE_DIFFICULTIES) expect(RESCUE_LEVEL[d]).toMatchObject(RESCUE_HOW[d]);
  });
  it("scores 10,000 for everyone found, a soft landing and par, less otherwise", () => {
    expect(scoreRescue({ found: 4, total: 4, time: 300, sink: 0.8 }, 300).total).toBe(10_000);
    expect(scoreRescue({ found: 3, total: 4, time: 300, sink: 0.8 }, 300).total).toBe(10_000 - 1500);
    expect(scoreRescue({ found: 4, total: 4, time: 450, sink: 0.8 }, 300).total).toBe(9000);
    expect(scoreRescue({ found: 4, total: 4, time: 300, sink: 2.5 }, 300).total).toBe(9000);
    expect(scoreRescue({ found: 4, total: 4, time: 300, sink: 5 }, 300).total).toBe(8000);
    expect(scoreRescue({ found: 0, total: 4, time: null, sink: null }, 300).total).toBe(0);
  });
  it("visits the nearest site first, then the nearest to that", () => {
    expect(visitOrder([{ x: 100, z: 0 }, { x: 10, z: 0 }, { x: 50, z: 0 }], 0, 0)).toEqual([1, 2, 0]);
    expect(rescuePar([{ x: 0, z: 0 }, { x: 500 / 3.6 * 10, z: 0 }])).toBeCloseTo(100);
  });
  it("is listed with a save key for every area and level", () => {
    const def = CHALLENGES.rescue;
    expect(def.variants.map((v) => v.id).sort()).toEqual(Object.keys(RESCUE_AREAS).sort());
    for (const v of def.variants) for (const d of CHALLENGE_DIFFICULTIES) expect(CHALLENGE_KEY_RE.test(challengeKey("rescue", v.id, d))).toBe(true);
    for (const a of Object.values(RESCUE_AREAS)) expect(a.sites.length).toBeGreaterThanOrEqual(RESCUE_LEVEL.ace.survivors);
  });
});

describe("search and rescue over the real terrain", () => {
  const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
  const data = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));
  applyFlatZones(data.header, data.heights, runwayZones(data.header));
  const hf = new HeightField(data.header, data.heights, data.water, runwayZones(data.header));
  const runways = runwaysWorld(data.header);

  it("every survivor can be found on a straight pass that clears the ground", () => {
    // the best straight line through the site: the jet dives in and climbs out at 24° (a gradient
    // of 0.45), keeps 60 m off the ground and still passes low enough on Ace, with a margin
    for (const id of Object.keys(RESCUE_AREAS)) {
      const p = planRescue(hf, runways, id, "ace", AIRCRAFT.fighter.spec);
      for (const s of p.sites) {
        let best = Infinity;
        for (let deg = 0; deg < 180; deg += 5) {
          const dx = Math.sin((deg * Math.PI) / 180), dz = -Math.cos((deg * Math.PI) / 180);
          let need = -Infinity;
          for (let t = -3000; t <= 3000; t += 50) need = Math.max(need, hf.heightAt(s.x + dx * t, s.z + dz * t) - s.ground + 60 - 0.45 * Math.abs(t));
          best = Math.min(best, need);
        }
        expect(best, `${id} ${s.name}`).toBeLessThan(RESCUE_LEVEL.ace.agl - 60);
        expect(hf.waterAt(s.x, s.z), `${id} ${s.name} is on land`).toBeLessThan(0.5);
      }
    }
  });
  it("the pass speed limit stays a margin over every jet's stall at every site", () => {
    for (const id of Object.keys(RESCUE_AREAS)) for (const d of CHALLENGE_DIFFICULTIES) {
      for (const a of Object.values(AIRCRAFT)) {
        const p = planRescue(hf, runways, id, d, a.spec);
        for (const s of p.sites) {
          expect(stallKmh(a.spec, s.ground + p.level.agl) * 1.2, `${id} ${d} ${s.name} ${a.id}`).toBeLessThan(s.speed);
          expect(s.speed, `${id} ${d} ${s.name} ${a.id}: the limit is raised only a little`).toBeLessThanOrEqual(p.level.speed * 1.2);
        }
      }
    }
  });
  it("starts clear of the ground, and par fits well inside the time limit", () => {
    for (const id of Object.keys(RESCUE_AREAS)) for (const d of CHALLENGE_DIFFICULTIES) {
      const p = planRescue(hf, runways, id, d, AIRCRAFT.fighter.spec);
      expect(p.start.y - hf.heightAt(p.start.x, p.start.z), `${id} start`).toBeGreaterThan(300);
      expect(p.par, `${id} ${d} par`).toBeLessThan(CHALLENGES.rescue.levels[d].timeLimit * 0.75);
      expect(p.par).toBeGreaterThan(120);
    }
  });
});
