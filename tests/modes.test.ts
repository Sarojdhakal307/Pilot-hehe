import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { modeModule } from "../src/game/modes";
import { SCORE_ATTACK_SECONDS } from "../src/game/modes/explore";
import type { ModeHost } from "../src/game/modes";
import type { FlightRecord, GameMode, Telemetry } from "../src/game/types";

function host(over: Partial<Record<string, unknown>> = {}) {
  const finish = vi.fn();
  const h = {
    ac: { pos: new THREE.Vector3(0, 5000, 0), speed: 200, agl: 3000, onGround: false, everAirborne: true },
    audio: { chime() {}, bonus() {}, click() {} },
    events: { emit() {} },
    fx: { flash: 0 },
    score: { update: vi.fn(), addBonus: vi.fn() },
    places: [], visited: [],
    state: "playing", runTime: 0, touchedDown: false, valley: false,
    race: null, battle: null, net: null, raceTm: {},
    completeTimer: -1, landedTimer: 0,
    haptic() {}, finish, clearRace: vi.fn(), clearBattle: vi.fn(),
    ...over,
  };
  return h as unknown as ModeHost & { finish: typeof finish };
}

describe("mode modules", () => {
  it("every game mode has a module", () => {
    for (const m of ["free", "mission", "score", "race", "combat", "dogfight"] as GameMode[]) expect(modeModule(m).id).toBe(m);
  });

  it("only free flight is crash-proof among Explore modes; battles never are", () => {
    expect(modeModule("free").invulnerable(host())).toBe(true);
    expect(modeModule("mission").invulnerable(host())).toBe(false);
    expect(modeModule("combat").invulnerable(host())).toBe(false);
  });

  it("score attack ends when the clock runs out and shows the time left", () => {
    const h = host({ runTime: SCORE_ATTACK_SECONDS });
    modeModule("score").step(h, 1 / 60);
    expect(h.finish).toHaveBeenCalledWith("timeup");
    const t = { timeLeft: -1 } as Telemetry;
    modeModule("score").hud(host({ runTime: 100 }), t);
    expect(t.timeLeft).toBe(SCORE_ATTACK_SECONDS - 100);
  });

  it("Explore ends with a safe landing after rolling to a stop", () => {
    const h = host({ touchedDown: true, ac: { pos: new THREE.Vector3(), speed: 2, agl: 0, onGround: true, everAirborne: true } });
    for (let i = 0; i < 80; i++) modeModule("mission").step(h, 1 / 60);
    expect(h.finish).toHaveBeenCalledWith("landed");
  });

  it("races and battles don't score the flight or end on landing", () => {
    for (const m of ["race", "combat", "dogfight"] as GameMode[]) {
      const h = host({ touchedDown: true, ac: { pos: new THREE.Vector3(), speed: 0, agl: 0, onGround: true, everAirborne: true } });
      for (let i = 0; i < 120; i++) modeModule(m).step(h, 1 / 60);
      expect(h.finish).not.toHaveBeenCalled();
      expect((h.score.update as unknown as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    }
  });

  it("a finished race ends the run 2.5 s later; the record carries race data and no score", () => {
    const race = { finishMs: 61000, spectating: false, course: { def: { id: "phewa" }, laps: 3, total: 19 }, tracker: { k: 19 }, online: false };
    const h = host({ race, completeTimer: 0 });
    expect(modeModule("race").invulnerable(h)).toBe(true);
    for (let i = 0; i < 140; i++) modeModule("race").step(h, 1 / 60);
    expect(h.finish).not.toHaveBeenCalled();
    for (let i = 0; i < 20; i++) modeModule("race").step(h, 1 / 60);
    expect(h.finish).toHaveBeenCalledWith("completed");
    const rec = { score: 500, duration: 70, himals: ["everest"] } as FlightRecord;
    modeModule("race").results(h, rec);
    expect(rec).toMatchObject({ score: 0, duration: 61, himals: [], race: { course: "phewa", laps: 3, timeMs: 61000, gates: 19, total: 19, online: false } });
  });

  it("leaving a mode drops its own state", () => {
    const h = host();
    modeModule("race").teardown(h);
    expect(h.clearRace).toHaveBeenCalled();
    modeModule("dogfight").teardown(h);
    expect(h.clearBattle).toHaveBeenCalled();
  });
});
