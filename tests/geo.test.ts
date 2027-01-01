import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { metresPerDegree } from "../src/game/geo/projection";
import { REAL_PROJECTION, WORLDS, chooseWorld } from "../src/game/geo/worlds";
import { HeightField } from "../src/game/terrain/heightfield";
import { decodeTerrain } from "../src/game/terrain/format";
import { geoToWorld } from "../src/game/world/world";

const KTM = [85.3591, 27.6966], LUKLA = [86.7295, 27.6868], EVEREST = [86.925, 27.9881];

/** World metres per real metre, east-west and north-south, from a small step at a place. */
function scaleAt(lon: number, lat: number) {
  const d = 0.001, m = metresPerDegree(lat);
  const a = REAL_PROJECTION.toWorld(lon - d, lat), b = REAL_PROJECTION.toWorld(lon + d, lat);
  const s = REAL_PROJECTION.toWorld(lon, lat - d), n = REAL_PROJECTION.toWorld(lon, lat + d);
  return { ew: (b.x - a.x) / (2 * d * m.lon), ns: (s.z - n.z) / (2 * d * m.lat) };
}

describe("real world projection", () => {
  it("round-trips to well under a millimetre across the map", () => {
    for (let lon = 80; lon <= 88.4; lon += 0.7) for (let lat = 26.3; lat <= 30.5; lat += 0.35) {
      const w = REAL_PROJECTION.toWorld(lon, lat), g = REAL_PROJECTION.toGeo(w.x, w.z);
      expect(Math.abs(g.lon - lon)).toBeLessThan(1e-9);
      expect(Math.abs(g.lat - lat)).toBeLessThan(1e-9);
    }
  });
  it("has east at +x and north at -z", () => {
    const k = REAL_PROJECTION.toWorld(KTM[0], KTM[1]), e = REAL_PROJECTION.toWorld(EVEREST[0], EVEREST[1]);
    expect(e.x).toBeGreaterThan(k.x);
    expect(e.z).toBeLessThan(k.z);
  });
  it("is true to size: within 0.7% in the Kathmandu-Everest area and 3.2% anywhere on the map", () => {
    for (const [lon, lat] of [KTM, LUKLA, EVEREST]) {
      const s = scaleAt(lon, lat);
      expect(Math.abs(s.ew - 1)).toBeLessThan(0.007);
      expect(Math.abs(s.ns - 1)).toBeLessThan(0.007);
    }
    for (const lat of [26.3, 30.5]) {
      const s = scaleAt(84, lat);
      expect(Math.abs(s.ew - 1)).toBeLessThan(0.032);
      expect(Math.abs(s.ns - 1)).toBeLessThan(0.032);
    }
  });
  it("puts Lukla about 135 km from Kathmandu", () => {
    const k = REAL_PROJECTION.toWorld(KTM[0], KTM[1]), l = REAL_PROJECTION.toWorld(LUKLA[0], LUKLA[1]);
    const d = Math.hypot(l.x - k.x, l.z - k.z);
    expect(d).toBeGreaterThan(134_000);
    expect(d).toBeLessThan(136_500);
  });
});

describe("worlds", () => {
  it("plays the classic world until the real one has data, whatever the flag says", () => {
    expect(chooseWorld(false).id).toBe("classic");
    expect(WORLDS.real.terrainUrl).toBeNull();
    expect(chooseWorld(true).id).toBe("classic");
  });
  it("the classic height field projects exactly like its file's grid, and back", () => {
    const d = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.resolve(__dirname, "../public/terrain/nepal-v1.bin")))));
    const hf = new HeightField(d.header, d.heights, d.water);
    for (const [lon, lat] of [KTM, LUKLA, EVEREST]) {
      const w = hf.projection.toWorld(lon, lat);
      expect(w).toEqual(geoToWorld(d.header, lon, lat));
      const g = hf.projection.toGeo(w.x, w.z);
      expect(g.lon).toBeCloseTo(lon, 9);
      expect(g.lat).toBeCloseTo(lat, 9);
    }
  });
});
