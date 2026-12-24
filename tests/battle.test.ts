import { describe, expect, it, beforeEach } from "vitest";
import { Battle } from "../src/server/game/battle";
import { loadServerTerrain } from "../src/server/game/terrain";
import { rng } from "../src/game/combat/kinematics";
import { BANDIT, GUN, JET_HP, MISSILE, RESPAWN_MS, COMBAT_WAVES, ENT_ID_BASE, FLAG_LEADER } from "../src/game/combat/weapons";
import { CHAPTERS, TEAM_KILLS } from "../src/game/combat/campaign";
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
    expect(done[0].why).toBe("hit");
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

describe("battle: Strike chapters, difficulty and team dogfights", () => {
  beforeEach(() => { now = 5_000_000; });

  const strike = (start: "pokhara-air" | "everest-air", difficulty: "recruit" | "pilot" | "ace") => {
    sent = [];
    return new Battle({ now: () => now, ground, start, mode: "combat", difficulty, send: (m) => sent.push(m), rng: rng(3) }, now);
  };
  const clearWave = (b: Battle) => {
    for (const bd of b.bandits.values()) bd.alive = false;
    now += 50;
    b.tick();
    now += 20_000;
    b.tick();
  };

  it("takes its wave count from the chapter and sends the leader with the final wave", () => {
    const first = strike("pokhara-air", "pilot");
    expect(first.waves).toBe(CHAPTERS[0].waves);
    const last = strike("everest-air", "pilot");
    expect(last.waves).toBe(CHAPTERS[3].waves);
    last.setJets([{ owner: 0, crew: [0] }]);
    now += 4100;
    last.tick();
    for (let w = 1; w < last.waves; w++) {
      expect([...last.bandits.values()].some((bd) => bd.leader)).toBe(false);
      clearWave(last);
    }
    expect(last.wave).toBe(last.waves);
    const leaders = [...last.bandits.values()].filter((bd) => bd.leader && bd.alive);
    expect(leaders).toHaveLength(1);
    expect(leaders[0].name).toBe(CHAPTERS[3].leader);
    expect(leaders[0].maxHp).toBeGreaterThan(BANDIT.hp * 2);
    // the leader is flagged and its health goes out as a percentage
    const e = last.entities(now).find((x) => x[0] === leaders[0].id)!;
    expect(e[11] & FLAG_LEADER).toBeTruthy();
    expect(e[12]).toBe(100);
    clearWave(last);
    expect(last.victory).toBe(true);
  });

  it("scales waves and enemy fire by difficulty", () => {
    const sizes = (d: "recruit" | "pilot" | "ace") => {
      const b = strike("pokhara-air", d);
      b.setJets([{ owner: 0, crew: [0] }]);
      now += 4100;
      b.tick();
      return { b, n: b.banditsAlive };
    };
    const r = sizes("recruit"), p = sizes("pilot"), a = sizes("ace");
    expect(r.n).toBeLessThan(p.n);
    expect(a.n).toBeGreaterThan(p.n);
    // recruit bandits are slower to turn and miss more
    const rb = [...r.b.bandits.values()][0], ab = [...a.b.bandits.values()][0];
    expect(rb.g).toBeLessThan(ab.g);
    expect(rb.aim).toBeGreaterThan(ab.aim);
    expect(rb.missiles).toBe(0);
    expect(ab.missiles).toBeGreaterThan(0);
  });

  it("team dogfight: no friendly fire, kills count for the team, first to the target wins", () => {
    sent = [];
    const team = (owner: number) => owner % 2;
    const b = new Battle({ now: () => now, ground, start: "pokhara-air", mode: "dogfight", teamOf: team, send: (m) => sent.push(m), rng: rng(9) }, now);
    b.setJets([{ owner: 0, crew: [0] }, { owner: 2, crew: [2] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    // 0 shoots its teammate 2: no hits
    let jets = [{ owner: 0, z0: 0 }, { owner: 2, z0: -600 }, { owner: 1, z0: -20000 }];
    fly(b, jets, 1000, t0);
    for (let i = 0; i < 10; i++) { b.gun(0, now); fly(b, jets, 100, t0); }
    expect(of("hit").filter((h) => h.target === 2)).toHaveLength(0);
    // 0 shoots enemy 1 until it's down: a kill for team 0
    jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -600 }, { owner: 2, z0: -20000 }];
    const t1 = now;
    fly(b, jets, 1000, t1);
    for (let i = 0; i < 40 && b.isAlive(1); i++) { b.gun(0, now); fly(b, jets, 100, t1); }
    expect(b.isAlive(1)).toBe(false);
    expect(b.teamKills).toEqual([1, 0]);
    expect(b.rows([{ slot: 1, name: "B", color: 0, jet: 1 }])[0].team).toBe(1);
    // reaching the target ends it with a winning team
    b.teamKills[0] = TEAM_KILLS - 1;
    now += RESPAWN_MS;
    b.jetState(1, now, state(zAt(now, -600, t1), FLAG_RESPAWN));
    for (let i = 0; i < 40 && b.isAlive(1); i++) { b.gun(0, now); fly(b, jets, 100, t1); }
    expect(b.finished).toBe(true);
    expect(b.winner).toBe(0);
  });
});

describe("battle: aircraft types and missile loads", () => {
  beforeEach(() => { now = 5_000_000; });

  const dogfight = (planes: Record<number, "light" | "fighter" | "interceptor" | "stealth">, missiles?: number, random?: () => number) => {
    sent = [];
    return new Battle({ now: () => now, ground, start: "pokhara-air", mode: "dogfight", missiles, planeOf: (o) => planes[o] ?? "fighter", send: (m) => sent.push(m), rng: random ?? rng(7) }, now);
  };
  const missileHit = (target: "light" | "interceptor") => {
    const b = dogfight({ 0: "fighter", 1: target });
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -3000 }];
    fly(b, jets, 500, t0);
    b.lock(0, 1);
    fly(b, jets, MISSILE.lockTime * 1000, t0);
    b.fire(0, 1);
    fly(b, jets, 14_000, t0);
    return of("hit").find((h) => h.kind === "missile")!.dmg;
  };

  it("armour: the interceptor takes less damage than the light fighter", () => {
    const heavy = missileHit("interceptor"), light = missileHit("light");
    expect(heavy).toBeLessThan(light);
  });

  it("stealth: a lock takes longer before a missile can be fired", () => {
    const b = dogfight({ 0: "fighter", 1: "stealth" });
    b.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -3000 }];
    fly(b, jets, 500, t0);
    b.lock(0, 1);
    fly(b, jets, MISSILE.lockTime * 1000, t0);
    b.fire(0, 1);
    expect(of("launch")).toHaveLength(0);
    fly(b, jets, MISSILE.lockTime * 1000, t0);
    b.fire(0, 1);
    expect(of("launch")).toHaveLength(1);
  });

  it("carries the room's missile load, and none in a guns-only room", () => {
    const eight = dogfight({}, 8);
    eight.setJets([{ owner: 0, crew: [0] }]);
    expect(eight.ammoOf(0)!.missiles).toBe(8);
    const none = dogfight({}, 0);
    none.setJets([{ owner: 0, crew: [0] }, { owner: 1, crew: [1] }]);
    const t0 = now;
    const jets = [{ owner: 0, z0: 0 }, { owner: 1, z0: -3000 }];
    fly(none, jets, 500, t0);
    none.lock(0, 1);
    fly(none, jets, MISSILE.lockTime * 1000, t0);
    none.fire(0, 1);
    expect(of("launch")).toHaveLength(0);
  });

  it("says why a missile missed", () => {
    const b = dogfight({}, undefined, () => 0.1); // every flare roll succeeds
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
    const done = of("mdone")[0];
    expect(done.hit).toBe(false);
    expect(done.why).toBe("decoy");
  });
});
