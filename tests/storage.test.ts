import { describe, expect, it } from "vitest";
import { sanitize, sanitizeSettings, defaultSettings } from "../src/game/settings";
import { recordFlight, EMPTY_STATS, type SaveData } from "../src/game/storage/storage";
import type { FlightRecord } from "../src/game/types";

describe("settings sanitising", () => {
  const d = defaultSettings(false, false);
  it("keeps valid stored values and fills missing ones", () => {
    const s = sanitizeSettings(d, { quality: "high", volume: { master: 0.3 } });
    expect(s.quality).toBe("high");
    expect(s.volume.master).toBe(0.3);
    expect(s.volume.engine).toBe(d.volume.engine);
  });
  it("rejects wrong types, unknown enums and junk", () => {
    const s = sanitizeSettings(d, { quality: "ultra", invertY: "yes", volume: { master: NaN }, extra: 1, view: 42 });
    expect(s.quality).toBe(d.quality);
    expect(s.invertY).toBe(d.invertY);
    expect(s.volume.master).toBe(d.volume.master);
    expect(s.view).toBe(d.view);
    expect("extra" in s).toBe(false);
  });
  it("survives null and primitives", () => {
    expect(sanitize(d, null)).toEqual(d);
    expect(sanitize(d, 5)).toEqual(d);
  });
});

describe("recordFlight", () => {
  const base: SaveData = { v: 1, settings: defaultSettings(false, false), stats: { ...EMPTY_STATS, himalsDiscovered: ["everest"] }, history: [] };
  const rec = (score: number, mode: FlightRecord["mode"] = "score"): FlightRecord => ({
    id: String(score), date: 1, mode, score, duration: 60, maxSpeed: 900, minAgl: 40, maxAgl: 900, himals: ["everest", "lhotse"], outcome: "crashed",
  });
  it("updates best, totals and discoveries", () => {
    const { data, newBest } = recordFlight(base, rec(5000), true);
    expect(newBest).toBe(true);
    expect(data.stats.highScore).toBe(5000);
    expect(data.stats.flights).toBe(1);
    expect(data.stats.totalFlightTime).toBe(60);
    expect(data.stats.himalsDiscovered.sort()).toEqual(["everest", "lhotse"]);
    expect(data.history).toHaveLength(1);
  });
  it("does not rank free flights", () => {
    const { data, newBest } = recordFlight(base, rec(99999, "free"), false);
    expect(newBest).toBe(false);
    expect(data.stats.highScore).toBe(0);
  });
});
