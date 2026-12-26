import { describe, expect, it } from "vitest";
import { defaultSettings } from "../src/game/settings";
import { migrate, parseSave, recordFlight, freshSave, SCHEMA_VERSION } from "../src/game/storage/storage";
import type { FlightRecord } from "../src/game/types";

const d = defaultSettings(false, false);
const NOW = Date.UTC(2026, 11, 1);
const flight = (id: string, mode: FlightRecord["mode"], score: number, date: number, race = false): FlightRecord => ({
  id, date, mode, score, duration: 60, maxSpeed: 800, minAgl: 30, maxAgl: 900, himals: [], outcome: "landed",
  ...(race ? { race: { course: "phewa", laps: 3, timeMs: 90000, gates: 19, total: 19, online: false } } : {}),
});

describe("save format v2", () => {
  const v1 = {
    v: 1,
    settings: { quality: "high", volume: { master: 0.4 } },
    stats: { highScore: 9000, totalFlightTime: 300, flights: 4, himalsDiscovered: ["everest"] },
    history: [
      flight("a", "mission", 4000, Date.UTC(2026, 5, 3)),
      flight("b", "mission", 9000, Date.UTC(2026, 6, 1)),
      flight("c", "score", 7000, Date.UTC(2026, 4, 20)),
      flight("d", "race", 0, Date.UTC(2026, 3, 9), true),
      flight("e", "free", 0, Date.UTC(2026, 6, 2)),
    ],
    raceBests: { "phewa:3": 90000 },
  };

  it("is version 3", () => expect(SCHEMA_VERSION).toBe(3));

  it("migrates a v1 save: keeps everything and rebuilds per-mode bests and the profile", () => {
    const s = parseSave(d, JSON.stringify(v1), NOW);
    expect(s.v).toBe(3);
    expect(s.settings.quality).toBe("high");
    expect(s.settings.volume.master).toBe(0.4);
    expect(s.stats).toEqual(v1.stats);
    expect(s.history).toHaveLength(5);
    expect(s.raceBests).toEqual({ "phewa:3": 90000 });
    expect(s.modeBests).toEqual({ mission: 9000, score: 7000 });
    expect(s.profile).toEqual({ created: Date.UTC(2026, 3, 9) });
  });

  it("migrates an unversioned save through every step", () => {
    const s = parseSave(d, JSON.stringify({ settings: {}, history: [flight("x", "score", 1200, Date.UTC(2026, 1, 1))] }), NOW);
    expect(s.v).toBe(3);
    expect(s.modeBests).toEqual({ score: 1200 });
    expect(s.profile?.created).toBe(Date.UTC(2026, 1, 1));
  });

  it("an empty v1 save gets empty bests and a profile created now", () => {
    const raw = migrate({ v: 1 }, NOW);
    expect(raw.modeBests).toEqual({});
    expect(raw.profile).toEqual({ created: NOW });
  });

  it("leaves a v2 save alone and sanitises junk", () => {
    const v2 = { v: 2, settings: {}, history: [], modeBests: { mission: 500, "BAD KEY": 3, score: -1, free: "x" }, profile: { created: NOW + 1e9 } };
    const s = parseSave(d, JSON.stringify(v2), NOW);
    expect(s.modeBests).toEqual({ mission: 500 });
    expect(s.profile?.created).toBe(NOW); // a future date is not trusted
  });

  it("rejects text that is not a save object", () => {
    expect(() => parseSave(d, "[1,2]", NOW)).toThrow();
    expect(() => parseSave(d, "{oops", NOW)).toThrow();
  });

  it("records per-mode bests for ranked flights only", () => {
    const base = freshSave(d, NOW);
    const a = recordFlight(base, flight("1", "mission", 3000, NOW), true).data;
    expect(a.modeBests).toEqual({ mission: 3000 });
    const b = recordFlight(a, flight("2", "mission", 2000, NOW), true).data;
    expect(b.modeBests?.mission).toBe(3000);
    const c = recordFlight(b, flight("3", "free", 99999, NOW), false).data;
    expect(c.modeBests?.free).toBeUndefined();
    const r = recordFlight(c, flight("4", "race", 0, NOW, true), false).data;
    expect(r.modeBests).toEqual({ mission: 3000 });
  });
});
