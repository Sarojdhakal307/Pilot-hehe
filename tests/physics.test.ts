import { describe, expect, it } from "vitest";
import { AIRCRAFT } from "../src/game/aircraft/catalog";
import {
  airDensity, liftCoefficient, dragCoefficient, engineThrust, controlAuthority, stallSpeed, levelTopSpeed, waveDrag, msToKmh, JET,
} from "../src/game/physics/aero";
import { Aircraft } from "../src/game/physics/flight";
import { HeightField } from "../src/game/terrain/heightfield";
import * as THREE from "three";

describe("aero helpers", () => {
  it("air thins with altitude", () => {
    expect(airDensity(0)).toBeCloseTo(1.225);
    expect(airDensity(8500)).toBeCloseTo(1.225 / Math.E, 3);
    expect(airDensity(-100)).toBeCloseTo(1.225);
  });
  it("lift is linear then drops after the stall", () => {
    expect(liftCoefficient(0)).toBe(0);
    expect(liftCoefficient(0.1)).toBeCloseTo(JET.clAlpha * 0.1);
    expect(liftCoefficient(-0.1)).toBeCloseTo(-liftCoefficient(0.1));
    expect(liftCoefficient(JET.alphaStall + 0.3)).toBeLessThan(liftCoefficient(JET.alphaStall));
  });
  it("drag grows with lift, transonic speed and gear", () => {
    expect(dragCoefficient(1, 0.5, 0)).toBeGreaterThan(dragCoefficient(0, 0.5, 0));
    expect(dragCoefficient(0, 1.0, 0)).toBeGreaterThan(dragCoefficient(0, 0.5, 0));
    expect(dragCoefficient(0, 0.5, 1)).toBeGreaterThan(dragCoefficient(0, 0.5, 0));
    expect(waveDrag(0.5)).toBe(0);
  });
  it("afterburner adds thrust and thrust lapses with altitude", () => {
    expect(engineThrust(1, true, 1.225)).toBeGreaterThan(engineThrust(1, false, 1.225));
    expect(engineThrust(1, false, airDensity(8000))).toBeLessThan(engineThrust(1, false, 1.225));
    expect(engineThrust(0, false, 1.225)).toBe(0);
  });
  it("controls are mushy when slow and full when fast", () => {
    expect(controlAuthority(0)).toBeCloseTo(0.12);
    expect(controlAuthority(1e6)).toBe(1);
  });
  it("has fighter-like speeds", () => {
    const vs = msToKmh(stallSpeed(0));
    expect(vs).toBeGreaterThan(200);
    expect(vs).toBeLessThan(300);
    const dry = msToKmh(levelTopSpeed(0, 1, false)), ab = msToKmh(levelTopSpeed(0, 1, true));
    expect(dry).toBeGreaterThan(1000);
    expect(dry).toBeLessThan(1300);
    expect(ab).toBeGreaterThan(dry + 150); // supersonic only with afterburner
  });
});

/** Flat 1000 m terrain for flight tests. */
function flatField(level = 50): HeightField {
  const cols = 64, rows = 64;
  const header = { cols, rows, cell: 2000, minX: -64000, minZ: -64000, lonW: 80, latN: 30, dLon: 0.01, dLat: 0.01, compression: 3 };
  return new HeightField(header, new Float32Array(cols * rows).fill(level), new Uint8Array(cols * rows));
}

describe("Aircraft", () => {
  const hf = flatField();
  const neutral = { pitch: 0, roll: 0, yaw: 0, throttle: 0.8, afterburner: false };

  it("takes off from a runway with full throttle and a gentle pull", () => {
    const ac = new Aircraft();
    ac.reset(0, 50 + 2.3, 0, 0, 0, true);
    let airborneAt = -1;
    for (let i = 0; i < 120 * 60; i++) {
      const pull = ac.speed > 75 ? 0.6 : 0;
      const r = ac.step(1 / 120, { ...neutral, throttle: 1, pitch: pull }, hf, false);
      expect(r).not.toBe("crash");
      if (!ac.onGround && airborneAt < 0) airborneAt = i / 120;
      if (ac.agl > 200) break;
    }
    expect(airborneAt).toBeGreaterThan(5);
    expect(airborneAt).toBeLessThan(40);
    expect(ac.agl).toBeGreaterThan(200);
    expect(ac.gearDown).toBe(false); // auto-retracted after climbing out
  });

  it("holds roughly level flight hands-off at cruise", () => {
    const ac = new Aircraft();
    ac.reset(0, 3000, 0, 0, 220, false);
    for (let i = 0; i < 120 * 10; i++) ac.step(1 / 120, neutral, hf, false);
    expect(Math.abs(ac.pos.y - 3000)).toBeLessThan(400);
    expect(ac.speed).toBeGreaterThan(150);
  });

  it("turns when banked and pulled, respecting the G limit", () => {
    const ac = new Aircraft();
    ac.reset(0, 4000, 0, 0, 250, false);
    const h0 = ac.headingDeg();
    let maxG = 0;
    for (let i = 0; i < 120 * 6; i++) {
      const roll = Math.abs(ac.rollDeg()) < 70 ? 1 : 0;
      ac.step(1 / 120, { ...neutral, throttle: 1, roll, pitch: 1 }, hf, false);
      maxG = Math.max(maxG, ac.gForce);
    }
    const turned = Math.abs(((ac.headingDeg() - h0 + 540) % 360) - 180);
    expect(turned).toBeGreaterThan(45);
    expect(maxG).toBeLessThan(JET.maxG + 1);
  });

  it("crashes into terrain, or bounces in free flight", () => {
    const dive = () => {
      const ac = new Aircraft();
      ac.reset(0, 250, 0, 0, 200, false);
      ac.quat.setFromAxisAngle({ x: 1, y: 0, z: 0 } as never, -0.6);
      ac.vel.set(0, -120, -160);
      return ac;
    };
    let ac = dive(), result = "none";
    for (let i = 0; i < 120 * 10 && result === "none"; i++) result = ac.step(1 / 120, neutral, hf, false);
    expect(result).toBe("crash");
    ac = dive();
    result = "none";
    for (let i = 0; i < 120 * 10 && result === "none"; i++) result = ac.step(1 / 120, neutral, hf, true);
    expect(result).toBe("bump");
    expect(ac.pos.y).toBeGreaterThan(50);
  });

  it("stalls when far too slow", () => {
    const ac = new Aircraft();
    ac.reset(0, 5000, 0, 0, 45, false);
    let stalled = false;
    for (let i = 0; i < 120 * 2; i++) { ac.step(1 / 120, { ...neutral, throttle: 0 }, hf, false); stalled ||= ac.stalling; }
    expect(stalled).toBe(true);
  });
});

describe("aircraft types", () => {
  it("trade speed for agility: the interceptor is fastest, the light fighter stalls slowest and rolls quickest", () => {
    const top = (id: keyof typeof AIRCRAFT) => levelTopSpeed(0, 1, true, AIRCRAFT[id].spec);
    expect(top("interceptor")).toBeGreaterThan(top("fighter"));
    expect(top("fighter")).toBeGreaterThan(top("light"));
    expect(stallSpeed(0, AIRCRAFT.light.spec)).toBeLessThan(stallSpeed(0, AIRCRAFT.fighter.spec));
    expect(AIRCRAFT.light.spec.rollRate).toBeGreaterThan(AIRCRAFT.interceptor.spec.rollRate);
    expect(AIRCRAFT.interceptor.damageTaken).toBeLessThan(AIRCRAFT.light.damageTaken);
    expect(AIRCRAFT.stealth.lockTime).toBeGreaterThan(1);
  });
});

describe("flight assist levels", () => {
  const hf = flatField();
  const STEP = 1 / 120;
  const fly = (assist: "arcade" | "assisted" | "sim", secs: number, c: { pitch?: number; roll?: number; throttle?: number; afterburner?: boolean },
    setup?: (ac: Aircraft) => void) => {
    const ac = new Aircraft();
    ac.assist = assist;
    ac.reset(0, 4000, 0, 0, 250, false);
    setup?.(ac);
    let maxG = 0;
    for (let i = 0; i < secs / STEP; i++) {
      ac.step(STEP, { pitch: c.pitch ?? 0, roll: c.roll ?? 0, yaw: 0, throttle: c.throttle ?? 0.8, afterburner: c.afterburner ?? false }, hf, true);
      maxG = Math.max(maxG, ac.gForce);
    }
    return { ac, maxG };
  };
  const bank = (deg: number) => (ac: Aircraft) => {
    ac.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, -1), (deg * Math.PI) / 180));
  };

  it("arcade levels the wings by itself; assisted holds the bank", () => {
    const arcade = fly("arcade", 4, {}, bank(35)).ac, assisted = fly("assisted", 4, {}, bank(35)).ac;
    expect(Math.abs(arcade.rollDeg())).toBeLessThan(5);
    expect(Math.abs(assisted.rollDeg())).toBeGreaterThan(20);
  });

  it("arcade loses less height from a banked glide than assisted", () => {
    const arcade = fly("arcade", 3, {}, bank(50)).ac, assisted = fly("assisted", 3, {}, bank(50)).ac;
    expect(arcade.pos.y).toBeGreaterThan(assisted.pos.y + 8);
  });

  it("every level has the same top speed and the same G limit, so none is faster or turns tighter", () => {
    const speeds = (["arcade", "assisted", "sim"] as const).map((a) => fly(a, 40, { throttle: 1, afterburner: true }).ac.speed);
    expect(Math.max(...speeds) - Math.min(...speeds)).toBeLessThan(Math.max(...speeds) * 0.01);
    for (const a of ["arcade", "assisted", "sim"] as const) {
      const { ac, maxG } = fly(a, 6, { pitch: 1, throttle: 1, afterburner: true });
      expect(maxG).toBeLessThan(ac.spec.maxG + 0.6);
    }
    // a full-pull loop takes about the same time whatever the assist (turn rate is the envelope)
    const pitchAfter = (["arcade", "assisted", "sim"] as const).map((a) => fly(a, 1.5, { pitch: 1, throttle: 1, afterburner: true }).ac.pitchDeg());
    expect(Math.max(...pitchAfter) - Math.min(...pitchAfter)).toBeLessThan(12);
  });

  it("simulation answers the stick with more inertia", () => {
    const sim = fly("sim", 0.12, { roll: 1 }).ac, assisted = fly("assisted", 0.12, { roll: 1 }).ac;
    expect(sim.rates.z).toBeGreaterThan(0);
    expect(sim.rates.z).toBeLessThan(assisted.rates.z);
  });

  it("arcade gets out of a deep stall sooner, without diving steeply, while the pilot keeps pulling", () => {
    const run = (a: "arcade" | "assisted") => {
      const ac = new Aircraft(); ac.assist = a; ac.reset(0, 4000, 0, 0, 250, false);
      ac.vel.multiplyScalar(50 / 250);
      let stalled = 0, minPitch = 0;
      for (let i = 0; i < 8 / STEP; i++) {
        ac.step(STEP, { pitch: 1, roll: 0, yaw: 0, throttle: 0.4, afterburner: false }, hf, true);
        if (ac.stalling) stalled++;
        minPitch = Math.min(minPitch, ac.pitchDeg());
      }
      return { stalled, minPitch };
    };
    const arcade = run("arcade"), assisted = run("assisted");
    expect(arcade.stalled).toBeLessThan(assisted.stalled * 0.9);
    expect(arcade.minPitch).toBeGreaterThan(-45); // never noses into a near-vertical dive
  });
});
