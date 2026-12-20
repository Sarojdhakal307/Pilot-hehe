import { describe, expect, it } from "vitest";
import {
  aglMultiplier, comboMultiplier, basePointsPerSecond, speedBonusPerSecond, ScoreKeeper, MAX_MULT, COMBO_STEP_SECONDS, VALLEY_BONUS,
} from "../src/game/scoring/scoring";

describe("aglMultiplier", () => {
  it("is maximal from the ground up to 300 m", () => {
    expect(aglMultiplier(0)).toBe(MAX_MULT);
    expect(aglMultiplier(50)).toBe(MAX_MULT);
    expect(aglMultiplier(300)).toBe(MAX_MULT);
  });
  it("decreases monotonically with height", () => {
    let prev = Infinity;
    for (let h = 0; h <= 8000; h += 100) {
      const m = aglMultiplier(h);
      expect(m).toBeLessThanOrEqual(prev + 1e-9);
      prev = m;
    }
  });
  it("is 1x at 1 km and almost nothing very high", () => {
    expect(aglMultiplier(1000)).toBeCloseTo(1, 5);
    expect(aglMultiplier(6000)).toBeLessThan(0.1);
    expect(aglMultiplier(6000)).toBeGreaterThan(0);
  });
});

describe("combo and speed", () => {
  it("caps the combo multiplier at 3x", () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(4)).toBe(2);
    expect(comboMultiplier(100)).toBe(3);
  });
  it("rewards speed", () => {
    expect(basePointsPerSecond(1200)).toBeGreaterThan(basePointsPerSecond(400));
    expect(speedBonusPerSecond(1200, 100)).toBeGreaterThan(0);
    expect(speedBonusPerSecond(1200, 800)).toBe(0); // not low
    expect(speedBonusPerSecond(500, 100)).toBe(0); // not fast
  });
});

describe("ScoreKeeper", () => {
  const run = (seconds: number, agl: number, valley = false) => {
    const popups: string[] = [];
    const k = new ScoreKeeper((text) => popups.push(text));
    for (let t = 0; t < seconds; t += 0.1) k.update(0.1, { agl, speedKmh: 900, valley, airborne: true });
    return { k, popups };
  };
  it("scores far more when flying low than high", () => {
    expect(run(30, 100).k.score).toBeGreaterThan(run(30, 4000).k.score * 20);
  });
  it("builds a combo while low and loses it after climbing", () => {
    const { k, popups } = run(COMBO_STEP_SECONDS * 3 + 0.5, 120);
    expect(k.comboLevel).toBe(3);
    expect(popups.filter((p) => p.startsWith("COMBO")).length).toBe(3);
    for (let t = 0; t < 2; t += 0.1) k.update(0.1, { agl: 900, speedKmh: 900, valley: false, airborne: true });
    expect(k.comboLevel).toBe(0);
  });
  it("awards valley run bonuses", () => {
    const valley = run(8.5, 150, true).k.score;
    const open = run(8.5, 150, false).k.score;
    expect(valley - open).toBeCloseTo(VALLEY_BONUS * 2, 0);
  });
  it("does not score on the ground", () => {
    const k = new ScoreKeeper(() => {});
    k.update(5, { agl: 0, speedKmh: 200, valley: false, airborne: false });
    expect(k.score).toBe(0);
  });
});
