import { describe, expect, it } from "vitest";
import { levelFor, xpForLevel, levelCost, rankFor, MAX_LEVEL, RANKS } from "../src/game/progression/levels";
import { flightXp, battleXp, onlineRaceXp, racePlaceXp, MIN_FLIGHT_S } from "../src/game/progression/xp";
import { ACHIEVEMENTS } from "../src/game/progression/achievements";
import { PAINT_LEVEL, TITLES, paintUnlocked, titleUnlocked } from "../src/game/progression/cosmetics";
import {
  applyBattle, applyFlight, applyRacePlace, emptyProgress, equip, mergeResults, mergeVerified, rebuildProgress, recordsBroken, sanitizeProgress,
} from "../src/game/progression/progress";
import { parseSave, freshSave } from "../src/game/storage/storage";
import { defaultSettings } from "../src/game/settings";
import { SKIN_IDS } from "../src/game/aircraft/paints";
import { CHAPTERS } from "../src/game/combat/campaign";
import type { FlightRecord } from "../src/game/types";

const NOW = Date.UTC(2026, 11, 26);
const ctx = { strike: {} };
const flight = (o: Partial<FlightRecord> = {}): FlightRecord => ({
  id: "f", date: NOW, mode: "mission", score: 0, duration: 300, maxSpeed: 900, minAgl: 120, maxAgl: 2000, himals: [], outcome: "ended", ...o,
});

describe("levels", () => {
  it("level 1 starts at 0 XP and each level costs a little more", () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(levelCost(1));
    for (let n = 2; n < MAX_LEVEL; n++) expect(xpForLevel(n + 1) - xpForLevel(n)).toBe(levelCost(n));
    expect(levelCost(10)).toBeGreaterThan(levelCost(1));
  });
  it("maps XP to a level with progress through it", () => {
    expect(levelFor(0)).toMatchObject({ level: 1, into: 0 });
    expect(levelFor(xpForLevel(7)).level).toBe(7);
    expect(levelFor(xpForLevel(7) - 1).level).toBe(6);
    const mid = levelFor(xpForLevel(5) + levelCost(5) / 2);
    expect(mid.level).toBe(5);
    expect(mid.frac).toBeCloseTo(0.5);
    expect(levelFor(1e12).level).toBe(MAX_LEVEL);
    expect(levelFor(NaN).level).toBe(1);
    expect(levelFor(-50).level).toBe(1);
  });
  it("ranks rise with level and start at Cadet", () => {
    expect(rankFor(1).name).toBe("Cadet");
    expect(rankFor(10).name).toBe("Flight Lieutenant");
    expect(rankFor(MAX_LEVEL).i).toBe(RANKS.length - 1);
    for (let i = 1; i < RANKS.length; i++) expect(RANKS[i].from).toBeGreaterThan(RANKS[i - 1].from);
  });
});

describe("flight XP", () => {
  it("pays first visits more than repeats", () => {
    const rec = flight({ himals: ["everest"], places: ["everest", "kathmandu"] });
    const first = flightXp(rec, new Set());
    const again = flightXp(rec, new Set(["everest", "kathmandu"]));
    expect(first.total).toBeGreaterThan(again.total);
    expect(first.items.find((i) => i.label === "New places")!.xp).toBe(150 + 75);
    expect(again.items.find((i) => i.label === "Revisits")!.xp).toBe(10);
  });
  it("rewards a smooth landing and completed missions", () => {
    const rough = flightXp(flight({ outcome: "landed", landingSink: 4 }), new Set());
    const smooth = flightXp(flight({ outcome: "landed", landingSink: 0.9 }), new Set());
    expect(smooth.total - rough.total).toBe(40);
    expect(flightXp(flight({ outcome: "completed" }), new Set()).items.some((i) => i.label === "Mission complete")).toBe(true);
  });
  it("gives nothing for a flight shorter than the minimum (no restart farming)", () => {
    expect(flightXp(flight({ duration: MIN_FLIGHT_S - 1, himals: ["everest"], places: ["everest"] }), new Set()).total).toBe(0);
  });
  it("caps air time and score", () => {
    const long = flightXp(flight({ duration: 99999, mode: "score", score: 9_999_999 }), new Set());
    expect(long.items.find((i) => i.label === "Air time")!.xp).toBe(300);
    expect(long.items.find((i) => i.label === "Score")!.xp).toBe(250);
  });
  it("races pay for the finish, gates and a personal best", () => {
    const r = flight({ mode: "race", duration: 90, race: { course: "phewa", laps: 1, timeMs: 90000, gates: 8, total: 8, online: false } });
    expect(flightXp(r, new Set(), true).total - flightXp(r, new Set(), false).total).toBe(60);
  });
  it("server and browser agree on online race XP", () => {
    const row = { timeMs: 80000, place: 1, gates: 8 };
    expect(onlineRaceXp(row, 4)).toBe(100 + 24 + racePlaceXp(1, 4).total);
    expect(racePlaceXp(1, 1).total).toBe(0); // racing alone is not a win
    expect(onlineRaceXp({ timeMs: null, place: null, gates: -5 }, 3)).toBe(0);
  });
  it("battle XP scales with kills (capped) and difficulty", () => {
    const easy = battleXp({ mode: "combat", kills: 2, won: true, difficulty: "recruit" });
    const hard = battleXp({ mode: "combat", kills: 2, won: true, difficulty: "ace" });
    expect(hard.total).toBeGreaterThan(easy.total);
    expect(battleXp({ mode: "dogfight", kills: 10_000, won: false, difficulty: "pilot" }).total).toBe(50 + 25 * 40);
  });
});

describe("progress", () => {
  it("stamps the passport, keeps records and earns achievements once", () => {
    let p = emptyProgress();
    const r1 = applyFlight(p, flight({ himals: ["everest"], places: ["everest", "kathmandu", "pokhara"], maxSpeed: 1300, outcome: "landed", landingSink: 1.1, minAgl: 12 }), ctx, false, NOW);
    p = r1.progress;
    expect(p.passport.everest).toBe(NOW);
    expect(p.records.topSpeed).toBe(1300);
    expect(p.records.lowestPass).toBe(12);
    expect(p.landings).toEqual({ total: 1, smooth: 1 });
    const ids = r1.earned.map((a) => a.id);
    for (const id of ["first-sortie", "eight-thousander", "sagarmatha", "valley-hop", "touchdown", "greaser", "supersonic", "nap-of-earth"]) expect(ids).toContain(id);
    const r2 = applyFlight(p, flight({ himals: ["everest"], places: ["everest"] }), ctx, false, NOW + 1);
    expect(r2.earned.map((a) => a.id)).not.toContain("sagarmatha");
    expect(r2.progress.achievements.sagarmatha).toBe(NOW);
    expect(r2.progress.xp).toBeGreaterThan(p.xp);
  });
  it("a crash does not count as a low pass", () => {
    const p = applyFlight(emptyProgress(), flight({ minAgl: 3, outcome: "crashed" }), ctx).progress;
    expect(p.records.lowestPass).toBe(0);
  });
  it("counts online podiums, wins and battles", () => {
    let p = applyRacePlace(emptyProgress(), 1, 5, ctx).progress;
    expect(p.races).toMatchObject({ podiums: 1, wins: 1 });
    p = applyRacePlace(p, 1, 1, ctx).progress; // alone in the room
    expect(p.races.wins).toBe(1);
    const b = applyBattle(p, { mode: "combat", kills: 6, won: true, difficulty: "pilot", coop: true, crewed: true }, ctx);
    expect(b.progress.battles).toMatchObject({ played: 1, kills: 6, coopWins: 1, crewed: 1 });
    expect(b.earned.map((a) => a.id)).toEqual(expect.arrayContaining(["first-kill", "ace-in-a-day", "wingmen", "two-seat"]));
  });
  it("campaign achievements read the Strike chapters won", () => {
    const strike = Object.fromEntries(CHAPTERS.map((c) => [c.start, ["ace"]]));
    const r = applyBattle(emptyProgress(), { mode: "combat", kills: 0, won: true, difficulty: "ace", coop: false, crewed: false }, { strike });
    expect(r.earned.map((a) => a.id)).toEqual(expect.arrayContaining(["chapter-won", "campaign", "ace-chapter"]));
  });
  it("verified online XP can raise local XP but never lower it", () => {
    const p = { ...emptyProgress(), xp: 5000 };
    expect(mergeVerified(p, 2000, NOW).xp).toBe(5000);
    expect(mergeVerified(p, 9000, NOW).xp).toBe(9000);
    expect(mergeVerified(p, 9000, NOW).verified).toEqual({ xp: 9000, at: NOW });
  });
});

describe("faked progress", () => {
  it("sanitising drops unknown achievements and places, clamps numbers and refuses locked cosmetics", () => {
    const p = sanitizeProgress({
      xp: 1e15, flights: -4, achievements: { "first-sortie": NOW, "made-up": NOW, greaser: "yes" },
      passport: { everest: NOW, atlantis: NOW }, records: { topSpeed: 99999, softestLanding: -1 },
      races: { courses: ["phewa", "moon"] }, equipped: { title: "roof-of-the-world", banner: "talon", badges: ["greaser", "first-sortie", "first-sortie"] },
    });
    expect(p.xp).toBe(50_000_000);
    expect(p.flights).toBe(0);
    expect(Object.keys(p.achievements)).toEqual(["first-sortie"]);
    expect(Object.keys(p.passport)).toEqual(["everest"]);
    expect(p.records.topSpeed).toBe(5000);
    expect(p.records.softestLanding).toBe(0);
    expect(p.races.courses).toEqual(["phewa"]);
    // max XP reaches the top title; the banner needs an achievement this save doesn't have
    expect(p.equipped.title).toBe("roof-of-the-world");
    expect(p.equipped.banner).toBe("dawn");
    expect(p.equipped.badges).toEqual(["first-sortie"]);
  });
  it("equip refuses a locked title and keeps an unlocked one", () => {
    const p = emptyProgress();
    expect(equip(p, { title: "himalayan-ace" })).toBe(p);
    const rich = { ...p, xp: xpForLevel(10) };
    expect(equip(rich, { title: "khumbu-regular" }).equipped.title).toBe("khumbu-regular");
  });
  it("titles and earned paints unlock by level only (the server can check those)", () => {
    for (const t of TITLES) {
      expect(titleUnlocked(t.id, t.level)).toBe(true);
      expect(titleUnlocked(t.id, t.level - 1)).toBe(false);
    }
    expect(titleUnlocked("nope", 60)).toBe(false);
    for (const [id, lvl] of Object.entries(PAINT_LEVEL)) {
      expect(SKIN_IDS).toContain(id);
      expect(paintUnlocked(id as never, lvl! - 1)).toBe(false);
      expect(paintUnlocked(id as never, lvl!)).toBe(true);
    }
    expect(paintUnlocked("himal", 0)).toBe(true);
  });
});

describe("migration to v3", () => {
  const d = defaultSettings(false, false);
  it("a guest's v2 save rebuilds progress from its history and totals", () => {
    const history = [
      flight({ id: "a", date: NOW - 3000, himals: ["everest"], places: ["everest"], outcome: "landed", landingSink: 1 }),
      flight({ id: "b", date: NOW - 2000, mode: "race", race: { course: "valley", laps: 2, timeMs: 120000, gates: 12, total: 12, online: false } }),
    ];
    const v2 = {
      v: 2, settings: {}, history, raceBests: { "valley:2": 120000, "khumbu:1": 300000 },
      // flights and discoveries older than the kept history
      stats: { highScore: 0, totalFlightTime: 7200, flights: 30, himalsDiscovered: ["everest", "makalu"] },
      profile: { created: NOW - 9e9 },
    };
    const s = parseSave(d, JSON.stringify(v2), NOW);
    expect(s.v).toBe(3);
    expect(s.progress.flights).toBe(30);
    expect(s.progress.records.airtime).toBe(7200);
    expect(Object.keys(s.progress.passport).sort()).toEqual(["everest", "makalu"]);
    expect(s.progress.races.courses.sort()).toEqual(["khumbu", "valley"]);
    expect(s.progress.achievements["hour-one"]).toBeDefined();
    expect(s.progress.achievements.greaser).toBeDefined();
    expect(levelFor(s.progress.xp).level).toBeGreaterThan(1);
  });
  it("a v3 save keeps its progress", () => {
    const fresh = freshSave(d, NOW);
    const withXp = { ...fresh, progress: { ...fresh.progress, xp: 12345, achievements: { "first-sortie": NOW } } };
    const s = parseSave(d, JSON.stringify(withXp), NOW);
    expect(s.progress.xp).toBe(12345);
    expect(s.progress.achievements).toEqual({ "first-sortie": NOW });
  });
  it("rebuilding an empty save gives empty progress", () => {
    const p = rebuildProgress({ highScore: 0, totalFlightTime: 0, flights: 0, himalsDiscovered: [] }, [], {}, NOW, ctx);
    expect(p.xp).toBe(0);
    expect(Object.keys(p.achievements)).toEqual([]);
  });
  it("every achievement has a unique id and an instruction", () => {
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    for (const a of ACHIEVEMENTS) expect(a.how.endsWith(".")).toBe(true);
  });
});

describe("Phase 8 results", () => {
  it("a clean finished race earns the clean-flight bonus", () => {
    const race = (clean: boolean) => flight({ mode: "race", duration: 90, race: { course: "phewa", laps: 1, timeMs: 90000, gates: 8, total: 8, online: false, clean } });
    expect(flightXp(race(true), new Set()).total - flightXp(race(false), new Set()).total).toBe(50);
    const p = applyFlight(emptyProgress(), race(true), ctx).progress;
    expect(p.records.cleanRaces).toBe(1);
  });
  it("lists records broken, but not first values", () => {
    const first = applyFlight(emptyProgress(), flight({ maxSpeed: 800, distance: 50_000 }), ctx);
    expect(recordsBroken(first)).toEqual([]);
    const second = applyFlight(first.progress, flight({ maxSpeed: 950, distance: 20_000, duration: 100 }), ctx);
    expect(recordsBroken(second).map((r) => r.label)).toEqual(["Top speed"]);
    expect(second.progress.records.distance).toBe(70_000);
    expect(second.progress.records.farthestFlight).toBe(50_000);
  });
  it("merges a flight and its race place into one result", () => {
    const a = applyFlight(emptyProgress(), flight({ mode: "race", duration: 90, race: { course: "phewa", laps: 1, timeMs: 90000, gates: 8, total: 8, online: true } }), ctx);
    const b = applyRacePlace(a.progress, 1, 4, ctx);
    const m = mergeResults(a, b);
    expect(m.gain.total).toBe(a.gain.total + b.gain.total);
    expect(m.progress).toBe(b.progress);
    expect(m.earned.map((x) => x.id)).toEqual([...a.earned, ...b.earned].map((x) => x.id));
  });
});
