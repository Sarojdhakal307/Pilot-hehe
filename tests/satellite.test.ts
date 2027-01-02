import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REAL_PROJECTION } from "../src/game/geo/worlds";
import { SATELLITE, satelliteRect } from "../src/game/world/satellite";

const root = path.resolve(__dirname, "..");
const script = fs.readFileSync(path.join(root, "scripts/build-satellite.mjs"), "utf8");
/** Width and height of a lossy WebP (VP8 key frame header). */
const size = (b: Buffer) => { const o = b.indexOf("VP8 ") + 8; return [b.readUInt16LE(o + 6) & 0x3fff, b.readUInt16LE(o + 8) & 0x3fff]; };

describe("satellite ground colour", () => {
  it("covers the area the pictures were made for", () => {
    const [, w, h, px] = /WIDTH = (\d+), HEIGHT = (\d+), PIXEL = (\d+)/.exec(script)!.map(Number);
    const [, lon, lat] = /CENTRE = \{ lon: ([\d.]+), lat: ([\d.]+) \}/.exec(script)!.map(Number);
    expect([w * px, h * px, lon, lat]).toEqual([SATELLITE.width, SATELLITE.height, SATELLITE.lon, SATELLITE.lat]);
  });

  it("puts the airport where the picture shows it, north up", () => {
    const r = satelliteRect(REAL_PROJECTION), p = REAL_PROJECTION.toWorld(85.3591, 27.6966);
    expect((p.x - r.x) * r.z).toBeCloseTo(0.498, 2);
    expect((p.z - r.y) * r.w).toBeCloseTo(0.512, 2);
    expect((REAL_PROJECTION.toWorld(85.36, 27.8).z - r.y) * r.w).toBeLessThan(0.2);
  });

  it("stays a small download", () => {
    const file = (n: string) => fs.readFileSync(path.join(root, `public${SATELLITE.url}-${n}.webp`));
    expect(size(file("light"))).toEqual([4096, 3072]);
    expect(size(file("light-half"))).toEqual([2048, 1536]);
    expect(size(file("colour"))).toEqual([1024, 768]);
    expect(file("light").length + file("colour").length).toBeLessThan(3e6);
    expect(file("light-half").length + file("colour").length).toBeLessThan(1.2e6);
  });
});
