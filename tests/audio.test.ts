import { describe, expect, it } from "vitest";
import { alertLevel, buffetAmount, duckLevel, rollAmount, spoolRpm, targetRpm, touchdownIntensity, weatherMix } from "../src/game/audio/mix";

describe("audio mix", () => {
  it("engine RPM follows the throttle and is off when inactive", () => {
    expect(targetRpm(false, 1, true)).toBe(0);
    expect(targetRpm(true, 0, false)).toBeCloseTo(0.25);
    expect(targetRpm(true, 1, false)).toBeCloseTo(1);
    expect(targetRpm(true, 1, true)).toBeGreaterThan(targetRpm(true, 1, false));
  });

  it("turbine spools with lag, not instantly", () => {
    let rpm = 0.25;
    rpm = spoolRpm(rpm, 1, 1 / 60);
    expect(rpm).toBeGreaterThan(0.25);
    expect(rpm).toBeLessThan(0.3);
    for (let i = 0; i < 60 * 4; i++) rpm = spoolRpm(rpm, 1, 1 / 60);
    expect(rpm).toBeGreaterThan(0.98);
    // a long frame never overshoots
    expect(spoolRpm(0.3, 1, 10)).toBeLessThanOrEqual(1);
    expect(spoolRpm(1, 0.25, 10)).toBeGreaterThanOrEqual(0.25);
  });

  it("buffet grows near the stall angle and is silent on the ground or at low airflow", () => {
    const stall = 0.3;
    expect(buffetAmount(0.05, stall, 150, false)).toBe(0);
    const near = buffetAmount(0.26, stall, 150, false);
    const past = buffetAmount(0.4, stall, 150, false);
    expect(near).toBeGreaterThan(0);
    expect(past).toBeGreaterThan(near);
    expect(past).toBeLessThanOrEqual(1);
    expect(buffetAmount(-0.4, stall, 150, false)).toBeCloseTo(past);
    expect(buffetAmount(0.4, stall, 150, true)).toBe(0);
    expect(buffetAmount(0.4, stall, 10, false)).toBe(0);
  });

  it("tyre rumble only on the ground, rising with speed", () => {
    expect(rollAmount(false, 60)).toBe(0);
    expect(rollAmount(true, 0)).toBe(0);
    expect(rollAmount(true, 40)).toBeGreaterThan(rollAmount(true, 20));
    expect(rollAmount(true, 200)).toBe(1);
  });

  it("harder touchdowns sound harder", () => {
    expect(touchdownIntensity(0)).toBeCloseTo(0.25);
    expect(touchdownIntensity(3)).toBeGreaterThan(touchdownIntensity(1));
    expect(touchdownIntensity(20)).toBe(1);
  });

  it("weather bed follows snowfall and cloud", () => {
    expect(weatherMix(0, 0, 200)).toEqual({ gust: 0, hiss: 0 });
    expect(weatherMix(1, 0, 200).gust).toBeGreaterThan(weatherMix(1, 0, 0).gust);
    expect(weatherMix(0, 1, 100).hiss).toBeGreaterThan(0);
  });

  it("warnings duck the rest and stay audible with effects at zero", () => {
    expect(duckLevel(false)).toBe(1);
    expect(duckLevel(true)).toBeLessThan(1);
    expect(alertLevel(0)).toBeGreaterThan(0.5);
    expect(alertLevel(1)).toBe(1);
  });
});
