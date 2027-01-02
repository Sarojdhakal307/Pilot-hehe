import { describe, expect, it } from "vitest";
import { REAL_AIRPORTS } from "../src/game/world/starts";
import { REAL_PROJECTION } from "../src/game/geo/worlds";
import { REAL_RUNWAYS, gradeTile, realRunways, runwayLevel, stripWeight } from "../src/game/world/runway";
import { CELLS, SIDE, sampleTile, tileFrame, tileSize } from "../src/game/stream/tiles";
import type { PlacedTile } from "../src/game/stream/protocol";
import type { Surface } from "../src/game/terrain/surface";
import type { RunwayWorld } from "../src/game/world/world";
import { Aircraft } from "../src/game/physics/flight";
import { airDensity } from "../src/game/physics/aero";
import { AIRCRAFT, AIRCRAFT_IDS } from "../src/game/aircraft/catalog";
import { engineThrust, levelTopSpeed, stallSpeed } from "../src/game/physics/aero";
import { approachSpeed, withFlaps } from "../src/game/landing/landing";

const all = realRunways(REAL_PROJECTION), [ktm, lukla, ...others] = all;
const at = (r: RunwayWorld, along: number, side = 0) => {
  const s = Math.sin(r.heading), c = Math.cos(r.heading), d = along - r.length / 2;
  return { x: r.x + s * d + c * side, z: r.z - c * d + s * side };
};

/** The ground around a runway, as the game has it: hilly full-detail tiles shaped by gradeTile. */
function ground(r: RunwayWorld): Surface {
  const f = tileFrame(REAL_PROJECTION), s = tileSize(f, 14), X = Math.floor((r.x - f.x0) / s), Y = Math.floor((r.z - f.z0) / s);
  const tiles: PlacedTile[] = [];
  for (let y = Y - 3; y <= Y + 3; y++) for (let x = X - 3; x <= X + 3; x++) {
    const t = { heights: new Float32Array(SIDE * SIDE), x: f.x0 + x * s, z: f.z0 + y * s, size: s };
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) t.heights[j * SIDE + i] = r.level - 60 + 25 * Math.sin((t.x + i * 34) / 300) + 25 * Math.cos((t.z + j * 34) / 210);
    gradeTile(t, all);
    tiles.push(t);
  }
  const heightAt = (x: number, z: number) => {
    const t = tiles.find((c) => x >= c.x && z >= c.z && x < c.x + s && z < c.z + s);
    return t ? sampleTile(t.heights, ((x - t.x) / s) * CELLS, ((z - t.z) / s) * CELLS) : 0;
  };
  return {
    projection: REAL_PROJECTION, sloped: true, heightAt,
    normalAt(x, z, out, e = 6) {
      const nx = heightAt(x - e, z) - heightAt(x + e, z), nz = heightAt(x, z - e) - heightAt(x, z + e), l = Math.hypot(nx, 2 * e, nz);
      out.x = nx / l; out.y = (2 * e) / l; out.z = nz / l;
      return out;
    },
  };
}
const luklaGround = ground(lukla), ktmGround = ground(ktm), DT = 1 / 120;

function jet(id: (typeof AIRCRAFT_IDS)[number]): Aircraft {
  const ac = new Aircraft();
  ac.spec = withFlaps(AIRCRAFT[id].spec);
  ac.assist = "arcade";
  return ac;
}

describe("real runways", () => {
  it("have the published length, direction and slope", () => {
    for (const r of all) {
      const def = REAL_RUNWAYS.find((d) => d.id === r.id)!, a = REAL_PROJECTION.toWorld(...def.from), b = REAL_PROJECTION.toWorld(...def.to);
      expect(Math.abs(Math.hypot(a.x - b.x, a.z - b.z) - r.length) / r.length, r.id).toBeLessThan(0.032); // the map's own scale error
      expect(r.profile!.at(-1)![0]).toBe(r.length);
    }
    expect((ktm.heading * 180) / Math.PI).toBeCloseTo(21.5, 0);
    expect(((lukla.heading * 180) / Math.PI + 360) % 360).toBeCloseTo(239.5, 0);
    expect((runwayLevel(lukla, 0) - runwayLevel(lukla, 527)) / 527).toBeCloseTo(0.117, 2);
  });
  it("are carried by the ground exactly where the jet rolls", () => {
    for (const [r, g, tol] of [[ktm, ktmGround, 0.25], [lukla, luklaGround, 0.02]] as const) {
      for (let d = 0; d <= r.length; d += 7) for (const side of [-r.width / 2, 0, r.width / 2]) {
        const p = at(r, d, side);
        expect(Math.abs(g.heightAt(p.x, p.z) - runwayLevel(r, d))).toBeLessThan(tol);
      }
      const far = at(r, r.length / 2, 900);
      expect(stripWeight(r, far.x, far.z, 100)).toBe(0);
    }
  });
});

describe("the other airports", () => {
  it("are all offered as a start, once", () => {
    expect(others.map((r) => r.id).sort()).toEqual([...REAL_AIRPORTS].sort());
  });
  for (const r of others) it(`carry and launch every jet: ${r.id}`, () => {
    const g = ground(r);
    for (let d = 0; d <= r.length; d += 11) for (const side of [-r.width / 2, 0, r.width / 2]) {
      const p = at(r, d, side);
      expect(Math.abs(g.heightAt(p.x, p.z) - runwayLevel(r, d))).toBeLessThan(0.25);
    }
    for (const id of AIRCRAFT_IDS) {
      const ac = jet(id), p = at(r, r.length < 1000 ? 20 : 120);
      ac.reset(p.x, g.heightAt(p.x, p.z) + ac.spec.gearHeight, p.z, r.heading, 0, true);
      let rolled = 0;
      for (let i = 0; i < 40 / DT && ac.agl < 120; i++) {
        expect(ac.step(DT, { pitch: ac.speed > 72 ? 0.35 : 0, roll: 0, yaw: 0, throttle: 1, afterburner: true }, g, false)).not.toBe("crash");
        if (ac.onGround) rolled = Math.hypot(ac.pos.x - p.x, ac.pos.z - p.z);
      }
      expect(ac.agl).toBeGreaterThan(120);
      expect(rolled).toBeLessThan(r.length);
    }
  });
});

describe("sloping ground", () => {
  it("lets a parked jet stand still, nose along the slope", () => {
    const ac = jet("fighter"), p = at(lukla, 20);
    ac.reset(p.x, luklaGround.heightAt(p.x, p.z) + 2.3, p.z, lukla.heading, 0, true);
    for (let i = 0; i < 600; i++) ac.step(DT, { pitch: 0, roll: 0, yaw: 0, throttle: 0, afterburner: false }, luklaGround, false);
    expect(Math.hypot(ac.pos.x - p.x, ac.pos.z - p.z)).toBeLessThan(0.5);
    expect(ac.onGround).toBe(true);
    expect(ac.pitchDeg()).toBeCloseTo(-6.6, 0);
  });

  for (const id of AIRCRAFT_IDS) {
    it(`takes the ${id} off from both runways`, () => {
      for (const [r, g] of [[ktm, ktmGround], [lukla, luklaGround]] as const) {
        const ac = jet(id), p = at(r, 20);
        ac.reset(p.x, g.heightAt(p.x, p.z) + ac.spec.gearHeight, p.z, r.heading, 0, true);
        for (let i = 0; i < 40 / DT && ac.agl < 120; i++) {
          const res = ac.step(DT, { pitch: ac.speed > 72 ? 0.35 : 0, roll: 0, yaw: 0, throttle: 1, afterburner: true }, g, false);
          expect(res).not.toBe("crash");
        }
        expect(ac.agl).toBeGreaterThan(120);
      }
    });

    it(`can land the ${id} uphill at Lukla and stop on the runway`, () => {
      // a pilot who flies 3 degrees down, then rounds out to meet the slope
      const up = { ...lukla, heading: lukla.heading + Math.PI }, ac = jet(id), v = approachSpeed(ac.spec, 2790) * 0.97;
      const slope = 61 / 527, g0 = -Math.tan((3 * Math.PI) / 180), g1 = slope - 0.02, touch = 60, R = (v * v) / (0.2 * 9.81), arc = (g1 - g0) * R;
      const path = (d: number) => { // height to hold at distance d past the threshold
        const end = 2784 + slope * touch + ac.spec.gearHeight, u = d - (touch - arc);
        return d > touch ? end + g1 * (d - touch) : u > 0 ? end - g1 * arc + ((g1 - g0) * arc) / 2 + g0 * u + (u * u) / (2 * R) : end - g1 * arc + ((g1 - g0) * arc) / 2 + g0 * u;
      };
      const want = (d: number) => (path(d + 1) - path(d - 1)) / 2;
      const p = at(up, -2500);
      ac.reset(p.x, path(-2500), p.z, up.heading, v, false);
      ac.gearDown = true; ac.gearT = 1; ac.autoGear = false;
      let touched = -1, res = "none", along = -2500;
      for (let i = 0; i < 90 / DT; i++) {
        const s = Math.sin(up.heading), c = Math.cos(up.heading), dx = ac.pos.x - up.x, dz = ac.pos.z - up.z;
        along = dx * s - dz * c + up.length / 2;
        // climb rate to hold the path, the lift that needs, and the angle of attack that gives it
        const q = 0.5 * airDensity(ac.pos.y) * ac.speed ** 2, climb = want(along) * v + (path(along) - ac.pos.y) * 0.6;
        const lift = ac.spec.mass * (9.81 + (want(along + 5) - want(along - 5)) * 0.1 * v * v + (climb - ac.vel.y) * 1.6);
        const turn = (lift / ac.spec.mass - 9.81) / ac.speed, alpha = lift / (q * ac.spec.wingArea * ac.spec.clAlpha);
        const pitch = Math.max(-1, Math.min(1, ((alpha - ac.alpha) * 4 + turn) / ac.spec.pitchRate));
        const onG = ac.onGround, thr = onG || along > -40 ? 0 : Math.max(0, Math.min(1, 0.45 + (v - ac.speed) * 0.15));
        res = ac.step(DT, { pitch: onG ? 0 : pitch, roll: 0, yaw: 0, throttle: thr, afterburner: false }, luklaGround, false);
        if (process.env.TRACE && i % 60 === 0) console.log(id, along.toFixed(0), (ac.pos.y - path(along)).toFixed(1), "v", ac.speed.toFixed(0), "agl", ac.agl.toFixed(1), "a", ac.alpha.toFixed(2), res);
        if (res === "touchdown" && touched < 0) touched = along;
        if (res === "crash" || (ac.onGround && ac.speed < 0.5)) break;
      }
      if (process.env.TRACE) console.log("==", id, res, "touch", touched.toFixed(0), "stop", along.toFixed(0), "v", v.toFixed(0));
      expect(res).not.toBe("crash");
      expect(touched).toBeGreaterThan(0);
      expect(along).toBeLessThan(527);
    });
  }

  describe("the mountain plane", () => {
    const J = AIRCRAFT.stol.spec;
    const plane = () => { const ac = new Aircraft(); ac.spec = J; ac.assist = "arcade"; return ac; };

    it("is slow, and lifts off any runway in a fraction of its length", () => {
      expect(stallSpeed(0, J)).toBeGreaterThan(28);
      expect(stallSpeed(0, J)).toBeLessThan(36);
      expect(levelTopSpeed(3000, 1, false, J)).toBeGreaterThan(75);
      expect(levelTopSpeed(3000, 1, true, J)).toBeLessThan(115);
      expect(engineThrust(1, true, 1.225, J)).toBe(engineThrust(1, false, 1.225, J));
      for (const r of all) {
        const g = ground(r), ac = plane(), p = at(r, 20);
        ac.reset(p.x, g.heightAt(p.x, p.z) + J.gearHeight, p.z, r.heading, 0, true);
        let rolled = 0;
        for (let i = 0; i < 90 / DT && ac.agl < 120; i++) {
          expect(ac.step(DT, { pitch: ac.speed > 40 ? 0.3 : 0, roll: 0, yaw: 0, throttle: 1, afterburner: true }, g, false), r.id).not.toBe("crash");
          if (ac.onGround) rolled = Math.hypot(ac.pos.x - p.x, ac.pos.z - p.z);
        }
        if (process.env.TRACE) console.log("roll", r.id, r.length.toFixed(0), rolled.toFixed(0), ac.speed.toFixed(0));
        expect(ac.agl, r.id).toBeGreaterThan(120);
        expect(rolled, r.id).toBeLessThan(r.length * 0.85);
        expect(ac.gearDown && ac.gearT === 1 && !ac.afterburner).toBe(true);
      }
    });

    it("still climbs over the high passes", () => {
      const flat: Surface = { ...ktmGround, heightAt: () => 0 }, ac = plane();
      ac.reset(0, 6000, 0, 0, 75, false);
      for (let i = 0; i < 60 / DT; i++) {
        const want = 0.03, pitch = Math.max(-1, Math.min(1, (want - ac.vel.y / ac.speed) * 3 - ac.rates.x));
        ac.step(DT, { pitch, roll: 0, yaw: 0, throttle: 1, afterburner: false }, flat, false);
      }
      if (process.env.TRACE) console.log("climb", ac.pos.y.toFixed(0), ac.speed.toFixed(0));
      expect(ac.pos.y).toBeGreaterThan(6080);
      expect(ac.stalling).toBe(false);
    });

    it("lands uphill at Lukla and stops in under 300 m, without a parachute", () => {
      const up = { ...lukla, heading: lukla.heading + Math.PI }, ac = plane(), v = approachSpeed(J, 2790);
      const slope = 61 / 527, touch = 60, s = Math.sin(up.heading), c = Math.cos(up.heading), g0 = -0.07, g1 = slope - 0.02, R = (v * v) / 2, arc = (g1 - g0) * R;
      const end = 2784 + slope * touch + J.gearHeight, low = end - g1 * arc + ((g1 - g0) * arc) / 2;
      const path = (d: number) => { const u = d - (touch - arc); return d > touch ? end + g1 * (d - touch) : low + g0 * u + (u > 0 ? (u * u) / (2 * R) : 0); };
      const want = (d: number) => (path(d + 1) - path(d - 1)) / 2;
      const p = at(up, -1500);
      ac.reset(p.x, path(-1500), p.z, up.heading, v, false);
      let touched = -1, along = -1500, res = "none", chute = false;
      for (let i = 0; i < 90 / DT; i++) {
        along = (ac.pos.x - up.x) * s - (ac.pos.z - up.z) * c + up.length / 2;
        const q = 0.5 * airDensity(ac.pos.y) * ac.speed ** 2, climb = want(along) * v + (path(along) - ac.pos.y) * 0.6;
        const lift = J.mass * (9.81 + (want(along + 5) - want(along - 5)) * 0.1 * v * v + (climb - ac.vel.y) * 1.6);
        const turn = (lift / J.mass - 9.81) / ac.speed, alpha = lift / (q * J.wingArea * J.clAlpha), onG = ac.onGround;
        const pitch = Math.max(-1, Math.min(1, ((alpha - ac.alpha) * 4 + turn) / J.pitchRate));
        res = ac.step(DT, { pitch: onG ? 0 : pitch, roll: 0, yaw: 0, throttle: onG || along > 0 ? 0 : Math.max(0, Math.min(1, 0.45 + (v - ac.speed) * 0.2)), afterburner: false }, luklaGround, false);
        chute ||= ac.chute;
        if (res === "touchdown" && touched < 0) touched = along;
        if (res === "crash" || (ac.onGround && ac.speed < 0.5)) break;
      }
      if (process.env.TRACE) console.log("land", res, touched.toFixed(0), along.toFixed(0), v.toFixed(0));
      expect(res).not.toBe("crash");
      expect(touched).toBeGreaterThan(0);
      expect(along).toBeLessThan(300);
      expect(chute).toBe(false);
    });
  });

  it("stops a jet that runs off the end into the hill", () => {
    const wall: Surface = { ...ktmGround, sloped: true, heightAt: (_x, z) => Math.max(0, -z - 200) * 0.6 };
    wall.normalAt = (_x, z, out) => { const k = z < -200 ? 0.6 : 0, l = Math.hypot(k, 1); out.x = 0; out.y = 1 / l; out.z = k / l; return out; };
    const ac = jet("fighter");
    ac.reset(0, 2.3, 0, 0, 50, true);
    let res = "none";
    for (let i = 0; i < 1200 && res !== "crash"; i++) res = ac.step(DT, { pitch: 0, roll: 0, yaw: 0, throttle: 0.5, afterburner: false }, wall, false);
    expect(res).toBe("crash");
  });
});
