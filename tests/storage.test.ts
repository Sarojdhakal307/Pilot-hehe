import { describe, expect, it } from "vitest";
import { sanitize, sanitizeSettings, defaultSettings } from "../src/game/settings";
import { recordFlight, EMPTY_STATS, type SaveData } from "../src/game/storage/storage";
import type { FlightRecord } from "../src/game/types";
import { emptyProgress } from "../src/game/progression/progress";

describe("settings sanitising", () => {
  const d = defaultSettings(false, false);
  it("keeps valid stored values and fills missing ones", () => {
    const s = sanitizeSettings(d, { quality: "high", volume: { master: 0.3 } });
    expect(s.quality).toBe("high");
    expect(s.volume.master).toBe(0.3);
    expect(s.volume.engine).toBe(d.volume.engine);
  });
  it("rejects wrong types, unknown enums and junk", () => {
    const s = sanitizeSettings(d, { quality: "extreme", invertY: "yes", volume: { master: NaN }, extra: 1, view: 42 });
    expect(s.quality).toBe(d.quality);
    expect(s.invertY).toBe(d.invertY);
    expect(s.volume.master).toBe(d.volume.master);
    expect(s.view).toBe(d.view);
    expect("extra" in s).toBe(false);
  });
  it("accepts the new quality tiers and colour grades, rejects unknown grades", () => {
    expect(sanitizeSettings(d, { quality: "cinematic", grade: "golden" }).quality).toBe("cinematic");
    expect(sanitizeSettings(d, { grade: "golden" }).grade).toBe("golden");
    expect(sanitizeSettings(d, { grade: "sepia" }).grade).toBe(d.grade);
  });
  it("moves players on the old W-down/S-up default to W-up/S-down, keeps custom keys", () => {
    const old = { bindings: { ...d.bindings, pitchUp: ["KeyS", "ArrowDown"], pitchDown: ["KeyW", "ArrowUp"] } };
    const s = sanitizeSettings(d, old);
    expect(s.bindings.pitchUp).toEqual(["KeyW", "ArrowDown"]);
    expect(s.bindings.pitchDown).toEqual(["KeyS", "ArrowUp"]);
    const custom = { bindings: { ...d.bindings, pitchUp: ["KeyI"], pitchDown: ["KeyK"] } };
    expect(sanitizeSettings(d, custom).bindings.pitchUp).toEqual(["KeyI"]);
  });
  it("survives null and primitives", () => {
    expect(sanitize(d, null)).toEqual(d);
    expect(sanitize(d, 5)).toEqual(d);
  });
});

describe("recordFlight", () => {
  const base: SaveData = { v: 1, settings: defaultSettings(false, false), stats: { ...EMPTY_STATS, himalsDiscovered: ["everest"] }, history: [], raceBests: {}, progress: emptyProgress() };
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

describe("race bests", () => {
  const base: SaveData = { v: 1, settings: defaultSettings(false, false), stats: { ...EMPTY_STATS, himalsDiscovered: [] }, history: [], raceBests: { "phewa:3": 90000 }, progress: emptyProgress() };
  const race = (timeMs: number | null): FlightRecord => ({
    id: "r", date: 1, mode: "race", score: 0, duration: 90, maxSpeed: 1000, minAgl: 50, maxAgl: 400, himals: [], outcome: "completed",
    race: { course: "phewa", laps: 3, timeMs, gates: 19, total: 19, online: false },
  });
  it("keeps the fastest time per course and laps", () => {
    const a = recordFlight(base, race(85000), false);
    expect(a.newBest).toBe(true);
    expect(a.data.raceBests["phewa:3"]).toBe(85000);
    const b = recordFlight(a.data, race(95000), false);
    expect(b.newBest).toBe(false);
    expect(b.data.raceBests["phewa:3"]).toBe(85000);
    expect(b.data.stats.highScore).toBe(0);
  });
  it("ignores unfinished races", () => {
    const r = recordFlight(base, race(null), false);
    expect(r.newBest).toBe(false);
    expect(r.data.raceBests).toEqual({ "phewa:3": 90000 });
  });
});

describe("paint settings", () => {
  const d = defaultSettings(false, false);
  it("keeps valid customisations and favourites, drops unknown paints and junk", () => {
    const s = sanitizeSettings(d, {
      skin: "aurora",
      paintMods: { gold: { metal: 5, c1: 0x123456 }, rainbow: { metal: 0.5 }, tiger: { evil: 1 }, chrome: "x" },
      favPaints: ["dragon", "rainbow", 3, "dragon", "neon"],
      hangarLight: "disco",
    });
    expect(s.skin).toBe("aurora");
    expect(s.paintMods).toEqual({ gold: { metal: 1, c1: 0x123456 } });
    expect(s.favPaints).toEqual(["dragon", "neon"]);
    expect(s.hangarLight).toBe(d.hangarLight);
  });
  it("starts with no customisations for old saves", () => {
    const s = sanitizeSettings(d, { skin: "gold" });
    expect(s.skin).toBe("gold");
    expect(s.paintMods).toEqual({});
    expect(s.favPaints).toEqual([]);
  });
});

describe("flight and HUD settings", () => {
  const d = defaultSettings(false, false);
  it("keeps a valid assist level and clamps the HUD text size", () => {
    const s = sanitizeSettings(d, { assist: "arcade", hudScale: 9, reducedMotion: true });
    expect(s.assist).toBe("arcade");
    expect(s.hudScale).toBe(1.4);
    expect(s.reducedMotion).toBe(true);
    expect(sanitizeSettings(d, { hudScale: 0.1 }).hudScale).toBe(0.85);
  });
  it("falls back to assisted for unknown levels and for old saves", () => {
    expect(sanitizeSettings(d, { assist: "autopilot" }).assist).toBe("assisted");
    const old = sanitizeSettings(d, { quality: "high" });
    expect(old.assist).toBe("assisted");
    expect(old.hudScale).toBe(1);
  });
});
