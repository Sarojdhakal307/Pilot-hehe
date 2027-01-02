import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { decodeTerrain } from "../src/game/terrain/format";
import { HeightField, applyFlatZones } from "../src/game/terrain/heightfield";
import { runwayZones, runwaysWorld } from "../src/game/world/world";
import {
  APPROACHES, APPROACH_IDS, DIFFICULTY, LANDING_DIFFICULTIES, LANDING_MAX, MEDAL_AT,
  FLAP_LIFT, approachSpeed, smoothPath, withFlaps,
  approachStart, fromRunway, fullPath, guidance, landingFrame, medalFor, nearestOnPath, nextApproach, pathMarks, runwayCoords, scoreLanding,
  type LandingOutcome, type Touchdown,
} from "../src/game/landing/landing";
import { recordFlight, EMPTY_STATS, parseSave, type SaveData } from "../src/game/storage/storage";
import { defaultSettings } from "../src/game/settings";
import { emptyProgress } from "../src/game/progression/progress";
import { flightXp } from "../src/game/progression/xp";
import type { FlightRecord, LandingRecord } from "../src/game/types";
import { AIRCRAFT, AIRCRAFT_IDS } from "../src/game/aircraft/catalog";
import { RUNWAYS } from "../src/game/himals/himals";

// a made-up runway pointing east (heading 90°), 2,000 m long
const rw = { x: 1000, z: 500, heading: Math.PI / 2, length: 2000, width: 50, level: 1000 };
const f = landingFrame(rw, false);
const a = APPROACHES.ktm02;

const td = (o: Partial<Touchdown> = {}): Touchdown => ({ along: a.aim, side: 0, sink: 0.3, headingErr: 0, speed: 70, ...o });
const out = (o: Partial<LandingOutcome> = {}): LandingOutcome => ({ touchdown: td(), bounces: 0, stopped: true, rollout: 900, fail: null, ...o });

describe("landing geometry", () => {
  it("puts the threshold at the start of the runway and measures along and across it", () => {
    expect(f.tx).toBeCloseTo(0);
    expect(f.tz).toBeCloseTo(500);
    const c = runwayCoords(f, 300, 520);
    expect(c.along).toBeCloseTo(300);
    expect(c.side).toBeCloseTo(20); // south of an eastbound runway is its right
    const p = fromRunway(f, c.along, c.side);
    expect(p.x).toBeCloseTo(300);
    expect(p.z).toBeCloseTo(520);
  });
  it("lands the other way when reversed", () => {
    const r = landingFrame(rw, true);
    expect(r.tx).toBeCloseTo(2000);
    expect(runwayCoords(r, 1700, 500).along).toBeCloseTo(300);
  });
  it("starts each approach on its path, heading for the next point", () => {
    for (const id of APPROACH_IDS) {
      const ap = APPROACHES[id];
      const s = approachStart(ap, f);
      const c = runwayCoords(f, s.x, s.z);
      expect(c.along).toBeCloseTo(ap.path[0][0]);
      expect(c.side).toBeCloseTo(ap.path[0][1]);
      expect(s.y).toBeCloseTo(f.level + ap.path[0][2]);
      const n = fullPath(ap)[1], np = fromRunway(f, n[0], n[1]);
      expect(Math.cos(s.heading - Math.atan2(np.x - s.x, -(np.z - s.z)))).toBeCloseTo(1);
    }
  });
  it("places hoops along the path and stops short of the runway", () => {
    const hoops = pathMarks(a, f, 420, 250);
    expect(hoops.length).toBeGreaterThan(8);
    expect(hoops.length).toBeLessThanOrEqual(24); // ApproachHoops holds 24
    const pts = fullPath(a);
    for (const h of hoops) {
      const c = runwayCoords(f, h.x, h.z);
      const n = nearestOnPath(pts, c.along, c.side);
      expect(Math.abs(n.cross)).toBeLessThan(1);
      expect(h.y - f.level).toBeCloseTo(n.height, 0);
      expect(n.remaining).toBeGreaterThanOrEqual(249);
      expect(Math.hypot(h.nx, h.nz)).toBeCloseTo(1);
    }
    for (const id of APPROACH_IDS) expect(pathMarks(APPROACHES[id], f, 420, 250).length).toBeLessThanOrEqual(24);
  });
});

describe("approach paths and speeds", () => {
  const heading = (p: number[], q: number[]) => Math.atan2(q[1] - p[1], q[0] - p[0]);
  it("rounds the corners into turns a jet can fly, ending lined up on the runway", () => {
    for (const id of APPROACH_IDS) {
      const ap = APPROACHES[id], pts = fullPath(ap);
      expect(pts[0]).toEqual(ap.path[0]);
      expect(pts[pts.length - 1]).toEqual([ap.aim, 0, 0]);
      let minR = Infinity;
      for (let i = 1; i < pts.length - 1; i++) {
        let turn = Math.abs(heading(pts[i], pts[i + 1]) - heading(pts[i - 1], pts[i]));
        if (turn > Math.PI) turn = 2 * Math.PI - turn;
        expect(turn).toBeLessThan((7 * Math.PI) / 180);
        const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
        if (turn > 0.01) minR = Math.min(minR, len / turn);
      }
      expect(minR).toBeGreaterThan(450); // the circuit's turn back to final is the tightest
      // the last leg is straight down the centreline
      const last = pts[pts.length - 2];
      expect(Math.abs(last[1])).toBeLessThan(1);
      expect(ap.aim - last[0]).toBeGreaterThanOrEqual(199);
    }
  });
  it("leaves straight paths alone", () => {
    const p: Array<[number, number, number]> = [[-3000, 0, 150], [-1000, 0, 50], [300, 0, 0]];
    expect(smoothPath(p, 900)).toEqual(p);
  });
  it("asks for an approach speed above the stall, lower with flaps, higher at Lukla", () => {
    for (const ac of AIRCRAFT_IDS.map((id) => AIRCRAFT[id])) { // the mountain plane is not in this mode
      const clean = approachSpeed(ac.spec, RUNWAYS.kathmandu.level), flaps = approachSpeed(withFlaps(ac.spec), RUNWAYS.kathmandu.level);
      expect(flaps).toBeCloseTo(clean / Math.sqrt(FLAP_LIFT), 5);
      expect(approachSpeed(withFlaps(ac.spec), RUNWAYS.lukla.level)).toBeGreaterThan(flaps);
      expect(flaps * 3.6).toBeGreaterThan(200);
      expect(flaps * 3.6).toBeLessThan(320);
    }
  });
});

describe("landing guidance", () => {
  const pts = fullPath(a);
  const on = (along: number, side: number, dh = 0) => {
    const n = nearestOnPath(pts, along, side);
    const p = fromRunway(f, along, side);
    return { p, y: f.level + n.height + dh };
  };
  it("is centred on the path and points down it", () => {
    // every hoop sits on the path
    for (const h of pathMarks(a, f, 420, 250)) {
      const g = guidance(a, f, h.x, h.y, h.z, Math.atan2(h.nx, -h.nz));
      expect(Math.abs(g.glideDots)).toBeLessThan(0.01);
      expect(Math.abs(g.locDots)).toBeLessThan(0.01);
      expect(g.toAim).toBeGreaterThan(250);
    }
  });
  it("shows above and below the glide path", () => {
    const { p, y } = on(-1000, 0);
    expect(guidance(a, f, p.x, y + 40, p.z, f.heading).glideDots).toBeGreaterThan(0.5);
    expect(guidance(a, f, p.x, y - 40, p.z, f.heading).glideDots).toBeLessThan(-0.5);
    expect(guidance(a, f, p.x, y + 5000, p.z, f.heading).glideDots).toBe(2.5); // full scale
  });
  it("shows left and right of the centreline and steers back", () => {
    const right = on(-800, 60);
    const g = guidance(a, f, right.p.x, right.y, right.p.z, f.heading);
    expect(g.final).toBe(true);
    expect(g.locDots).toBeGreaterThan(0);
    expect(g.steer).toBeLessThan(0); // turn left
    const left = on(-800, -60);
    const h = guidance(a, f, left.p.x, left.y, left.p.z, f.heading);
    expect(h.locDots).toBeLessThan(0);
    expect(h.steer).toBeGreaterThan(0);
  });
  it("reports heading error against the runway", () => {
    const { p, y } = on(-500, 0);
    expect(guidance(a, f, p.x, y, p.z, f.heading + (10 * Math.PI) / 180).headingErr).toBeCloseTo(10);
  });
});

describe("landing scoring", () => {
  it("gives full marks for a perfect landing", () => {
    for (const d of LANDING_DIFFICULTIES) {
      const s = scoreLanding(a, f, d, out());
      expect(s.total).toBe(LANDING_MAX);
      expect(s.medal).toBe("gold");
    }
  });
  it("scores nothing for a failed attempt", () => {
    for (const fail of ["crash", "short", "offside", "overrun", "timeup", "quit"] as const) {
      expect(scoreLanding(a, f, "cadet", out({ fail })).total).toBe(0);
    }
    expect(scoreLanding(a, f, "cadet", out({ touchdown: null })).total).toBe(0);
  });
  it("takes points for a hard, long, off-centre, crabbed landing", () => {
    const s = scoreLanding(a, f, "pilot", out({ touchdown: td({ sink: 2, along: a.aim + 200, side: 8, headingErr: 6 }) }));
    const part = (label: string) => s.parts.find((p) => p.label === label)!.points;
    expect(part("Touchdown")).toBeLessThan(3000);
    expect(part("On the markers")).toBeLessThan(2500);
    expect(part("Centreline")).toBeLessThan(1500);
    expect(part("Lined up")).toBeLessThan(1000);
    expect(part("Stopped on the runway")).toBe(2000);
    expect(s.total).toBe(s.parts.reduce((t, p) => t + p.points, 0));
  });
  it("is harder on Ace than Cadet", () => {
    const o = out({ touchdown: td({ sink: 1.8, along: a.aim + 120, side: 5, headingErr: 3 }) });
    const c = scoreLanding(a, f, "cadet", o).total, p = scoreLanding(a, f, "pilot", o).total, x = scoreLanding(a, f, "ace", o).total;
    expect(c).toBeGreaterThan(p);
    expect(p).toBeGreaterThan(x);
  });
  it("penalises bounces and not stopping, never below zero", () => {
    expect(scoreLanding(a, f, "pilot", out({ bounces: 1 })).total).toBe(LANDING_MAX - 1000);
    expect(scoreLanding(a, f, "pilot", out({ stopped: false })).total).toBe(LANDING_MAX - 2000);
    expect(scoreLanding(a, f, "ace", out({ bounces: 20, touchdown: td({ sink: 5 }) })).total).toBe(0);
  });
  it("hands out medals at the thresholds", () => {
    expect(medalFor(MEDAL_AT.gold)).toBe("gold");
    expect(medalFor(MEDAL_AT.gold - 1)).toBe("silver");
    expect(medalFor(MEDAL_AT.silver - 1)).toBe("bronze");
    expect(medalFor(MEDAL_AT.bronze - 1)).toBeNull();
  });
  it("steps through every approach, then the next difficulty", () => {
    const seen: string[] = [];
    let n: ReturnType<typeof nextApproach> = { approach: APPROACH_IDS[0], difficulty: "cadet" };
    while (n) { seen.push(`${n.approach}:${n.difficulty}`); n = nextApproach(n.approach, n.difficulty); }
    expect(seen).toHaveLength(APPROACH_IDS.length * LANDING_DIFFICULTIES.length);
    expect(new Set(seen).size).toBe(seen.length);
  });
  it("makes later difficulties stricter", () => {
    expect(DIFFICULTY.cadet.forgive).toBeGreaterThan(DIFFICULTY.pilot.forgive);
    expect(DIFFICULTY.pilot.forgive).toBeGreaterThan(DIFFICULTY.ace.forgive);
    expect(DIFFICULTY.ace.guidance).toBe(false);
  });
});

describe("approaches over the real terrain", () => {
  const file = path.resolve(__dirname, "../public/terrain/nepal-v1.bin");
  const data = decodeTerrain(new Uint8Array(zlib.gunzipSync(fs.readFileSync(file))));
  applyFlatZones(data.header, data.heights, runwayZones(data.header));
  const hf = new HeightField(data.header, data.heights, data.water, runwayZones(data.header));
  const rws = runwaysWorld(data.header);

  for (const id of APPROACH_IDS) {
    it(`${id} clears the ground by at least 20 m, 50 m either side of the path`, () => {
      const ap = APPROACHES[id];
      const fr = landingFrame(rws.find((r) => r.id === ap.runway)!, ap.reverse);
      const pts = fullPath(ap);
      let worst = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const [a0, s0, h0] = pts[i], [a1, s1, h1] = pts[i + 1];
        const len = Math.hypot(a1 - a0, s1 - s0), ua = (a1 - a0) / len, us = (s1 - s0) / len;
        for (let d = 0; d <= len; d += 25) {
          const t = d / len, al = a0 + (a1 - a0) * t, sd = s0 + (s1 - s0) * t;
          if (al > -400) continue; // the last few hundred metres to the runway itself
          for (const off of [-50, 0, 50]) {
            const p = fromRunway(fr, al - us * off, sd + ua * off);
            worst = Math.min(worst, fr.level + h0 + (h1 - h0) * t - hf.heightAt(p.x, p.z));
          }
        }
      }
      expect(worst).toBeGreaterThan(20);
    });
    it(`${id} descends no steeper than 6° on any leg`, () => {
      const pts = fullPath(APPROACHES[id]);
      for (let i = 0; i < pts.length - 1; i++) {
        const [a0, s0, h0] = pts[i], [a1, s1, h1] = pts[i + 1];
        expect((Math.atan2(h0 - h1, Math.hypot(a1 - a0, s1 - s0)) * 180) / Math.PI).toBeLessThan(6);
      }
    });
  }
});

describe("landing bests and XP", () => {
  const base: SaveData = { v: 1, settings: defaultSettings(false, false), stats: { ...EMPTY_STATS, himalsDiscovered: [] }, history: [], raceBests: {}, progress: emptyProgress() };
  const land = (score: number, extra: Partial<LandingRecord> = {}): FlightRecord => ({
    id: "l", date: 1, mode: "landing", score, duration: 120, maxSpeed: 400, minAgl: 0, maxAgl: 300, himals: [], outcome: "landed",
    landing: { approach: "ktm02", difficulty: "pilot", score, medal: medalFor(score), fail: null, sink: 0.9, zone: 20, centre: 1, align: 1, bounces: 0, rollout: 900, hoops: 10, hoopsTotal: 12, parts: [], ...extra },
  });
  it("keeps the best score per approach and difficulty, apart from the high score", () => {
    const a1 = recordFlight(base, land(7200), true);
    expect(a1.newBest).toBe(true);
    expect(a1.data.landingBests?.["ktm02:pilot"]).toBe(7200);
    expect(a1.data.stats.highScore).toBe(0);
    expect(a1.data.modeBests?.landing).toBeUndefined();
    const a2 = recordFlight(a1.data, land(6000), true);
    expect(a2.newBest).toBe(false);
    expect(a2.data.landingBests?.["ktm02:pilot"]).toBe(7200);
    const a3 = recordFlight(a2.data, land(9100), true);
    expect(a3.newBest).toBe(true);
    expect(a3.data.landingBests?.["ktm02:pilot"]).toBe(9100);
  });
  it("drops junk landing bests from a stored save", () => {
    const d = defaultSettings(false, false);
    const raw = JSON.stringify({ ...base, landingBests: { "ktm02:ace": 8000, "ktm02:god": 5, "x:pilot": 3, "lukla06:cadet": 1e9, "ktmcircuit:pilot": "9" } });
    expect(parseSave(d, raw).landingBests).toEqual({ "ktm02:ace": 8000, "lukla06:cadet": 10_000 });
  });
  it("pays XP for the landing and medal, nothing for a failed attempt", () => {
    const gold = flightXp(land(9000), new Set());
    expect(gold.items.map((i) => i.label)).toEqual(["Landing", "Smooth touchdown", "Gold medal"]);
    expect(flightXp(land(9000), new Set(), true).items.map((i) => i.label)).toContain("Personal best");
    expect(flightXp(land(0, { fail: "short", medal: null }), new Set()).total).toBe(0);
    const plain = flightXp(land(4000, { sink: 2.5 }), new Set());
    expect(plain.items.map((i) => i.label)).toEqual(["Landing"]);
  });
});
