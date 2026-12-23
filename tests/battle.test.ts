import { describe, expect, it, beforeEach } from "vitest";
import { Battle } from "../src/server/game/battle";
import { loadServerTerrain } from "../src/server/game/terrain";
import { rng } from "../src/game/combat/kinematics";
import { GUN, JET_HP, MISSILE, RESPAWN_MS, COMBAT_WAVES, ENT_ID_BASE } from "../src/game/combat/weapons";
import { FLAG_CRASHED, FLAG_RESPAWN, type ServerMsg, type StateTuple } from "../src/game/net/protocol";

const ground = loadServerTerrain();
let now = 5_000_000;
let sent: ServerMsg[] = [];

function battle(mode: "combat" | "dogfight", seed = 7, random?: () => number) {
  sent = [];
  return new Battle({ now: () => now, ground, start: "pokhara-air", mode, send: (m) => sent.push(m), rng: random ?? rng(seed) }, now);
}

/** Two jets 600 m apart in line astern at 9 km, flying north (-Z) at 250 m/s. */
const ALT = 9000;
const state = (z: number, flags = 0): StateTuple => [0, ALT, z, 0, 0, 0, 1, 250, 0.9, flags];
const zAt = (t: number, z0: number, t0: number) => z0 - (250 * (t - t0)) / 1000;

function fly(b: Battle, jets: Array<{ owner: number; z0: number }>, ms: number, t0: number) {
  const end = now + ms;
  while (now < end) {
    now += 50;
    for (const j of jets) b.jetState(j.owner, now, state(zAt(now, j.z0, t0)));
    b.tick();
  }
}

const of = <T extends ServerMsg["t"]>(t: T) => sent.filter((m) => m.t === t) as Array<Extract<ServerMsg, { t: T }>>;

describe("battle: guns", () => {
  beforeEach(() => { now = 5_000_000; });

  it("hits a jet ahead (lag-compensated) and kills it after enough bursts", () => {
    const b = battle("dogfight");
    b.setJets([{ owner: 0, crew: [0, 2] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -600 }];
    fly(b, jets, 1000, t0);
    for (let i = 0; i < 30 && b.isAlive(1); i++) {
      b.gun(0, now);
      fly(b, jets, 100, t0);
    }
    const hits = of("hit").filter((h) => h.target === 1 && h.by === 0);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].kind).toBe("gun");
    expect(b.isAlive(1)).toBe(false);
    const kill = of("kill").find((k) => k.victim === 1)!;
    expect(kill.by).toBe(0);
    // both crew members of the shooting jet share the kill
    const rows = b.rows([{ slot: 0, name: "A", color: 0, jet: 0 }, { slot: 1, name: "B", color: 0, jet: 1 }, { slot: 2, name: "C", color: 0, jet: 0 }]);
    expect(rows.find((r) => r.slot === 0)!.kills).toBe(1);
    expect(rows.find((r) => r.slot === 2)!.kills).toBe(1);
    expect(rows.find((r) => r.slot === 1)!.deaths).toBe(1);
    // ammunition is spent per burst
    expect(b.ammoOf(0)!.ammo).toBeLessThan(GUN.ammo);
  });

  it("misses a jet that isn't in front of the guns", () => {
    const b = battle("dogfight");
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    // the target is behind the shooter
    const jets = [{ owner: 0, z0: -600 }, { owner: 1, z0: 0 }];
    fly(b, jets, 1000, t0);
    for (let i = 0; i < 10; i++) { b.gun(0, now); fly(b, jets, 100, t0); }
    expect(of("hit")).toHaveLength(0);
    expect(b.hpOf(1)).toBe(JET_HP);
  });

  it("has no friendly fire in co-op", () => {
    const b = battle("combat");
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -600 }];
    fly(b, jets, 1000, t0);
    for (let i = 0; i < 10; i++) { b.gun(0, now); fly(b, jets, 100, t0); }
    expect(of("hit").filter((h) => h.target === 1)).toHaveLength(0);
  });

  it("rate-limits gun bursts", () => {
    const b = battle("dogfight");
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    fly(b, [{ owner: 0, z0: 0 }, { owner: 1, z0: -600 }], 1000, t0);
    for (let i = 0; i < 50; i++) b.gun(0, now); // a flood in one instant
    expect(of("shots").length).toBeLessThanOrEqual(3);
  });
});

describe("battle: missiles", () => {
  beforeEach(() => { now = 5_000_000; });

  it("needs a lock, then tracks and hits", () => {
    const b = battle("dogfight");
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -3000 }];
    fly(b, jets, 500, t0);
    b.fire(0, 1); // no lock yet
    expect(of("launch")).toHaveLength(0);
    b.lock(0, 1);
    fly(b, jets, MISSILE.lockTime * 1000, t0);
    b.fire(0, 1);
    expect(of("launch")).toHaveLength(1);
    expect(b.ammoOf(0)!.missiles).toBe(MISSILE.count - 1);
    fly(b, jets, 14_000, t0);
    const done = of("mdone");
    expect(done).toHaveLength(1);
    expect(done[0].hit).toBe(true);
    const hit = of("hit").find((h) => h.kind === "missile")!;
    expect(hit.target).toBe(1);
    expect(hit.hp).toBeLessThan(JET_HP);
  });

  it("can be decoyed by flares", () => {
    const b = battle("dogfight", 1, () => 0.1); // every flare roll succeeds
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -3000 }];
    fly(b, jets, 500, t0);
    b.lock(0, 1);
    fly(b, jets, MISSILE.lockTime * 1000, t0);
    b.fire(0, 1);
    fly(b, jets, 1500, t0);
    b.flare(1);
    fly(b, jets, 14_000, t0);
    expect(of("mdone")[0]?.hit).toBe(false);
    expect(b.hpOf(1)).toBe(JET_HP);
  });
});

describe("battle: deaths, respawns and waves", () => {
  beforeEach(() => { now = 5_000_000; });

  it("terrain crash kills; the jet revives only after the respawn time", () => {
    const b = battle("dogfight");
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    now += 100;
    b.jetState(0, now, state(0));
    now += 50;
    b.jetState(0, now, state(0, FLAG_CRASHED));
    expect(b.isAlive(0)).toBe(false);
    expect(of("kill")[0]).toMatchObject({ victim: 0, by: null, kind: "terrain" });
    now += 1000;
    b.jetState(0, now, state(0, FLAG_RESPAWN));
    expect(b.isAlive(0)).toBe(false); // too early
    now += RESPAWN_MS;
    b.jetState(0, now, state(0, FLAG_RESPAWN));
    expect(b.isAlive(0)).toBe(true);
    expect(b.hpOf(0)).toBe(JET_HP);
  });

  it("sends waves of bandits in co-op and wins when every wave is down", () => {
    const b = battle("combat");
    b.setJets([{ owner: 0, crew: [0] }]);
    now += 4100;
    b.tick();
    const w = of("wave");
    expect(w).toHaveLength(1);
    expect(w[0].wave).toBe(1);
    expect(b.banditsAlive).toBe(w[0].count);
    const ents = b.entities(now);
    expect(ents.length).toBeGreaterThan(0);
    expect(ents[0][0]).toBeGreaterThanOrEqual(ENT_ID_BASE);
    // clear each wave by hand
    for (let wave = 1; wave <= COMBAT_WAVES; wave++) {
      for (const bd of b.bandits.values()) bd.alive = false;
      now += 50;
      b.tick();
      now += 20_000;
      b.tick();
    }
    expect(b.finished).toBe(true);
    expect(b.victory).toBe(true);
  });
});
