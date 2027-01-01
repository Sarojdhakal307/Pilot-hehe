// Server-authoritative combat for one room: player jets' health, guns (with lag compensation),
// missiles, flares, AI bandit waves (co-op) and scoring. Transport-agnostic and clock-injected,
// like rooms.ts, so it is unit-tested with fake time.
import type { StartLocation } from "../../game/types";
import {
  FLAG_CRASHED, FLAG_RESPAWN, FLAG_SMOKE, type BattleRow, type EntEntry, type ServerMsg, type StateTuple, type WeaponKind, type MissileEnd,
} from "../../game/net/protocol";
import { INTERP_DELAY_MS, SnapshotBuffer, type Pose } from "../../game/net/interp";
import {
  BANDIT, COMBAT_TIME_LIMIT_MS, DOGFIGHT_KILLS, DOGFIGHT_TIME_LIMIT_MS, ENT_BANDIT, ENT_ID_BASE, ENT_MISSILE,
  FLAG_LEADER, FLARES, GUN, HOSTILE_FORCE, JET_HP, KILL_CREDIT_MS, LEADER, MISSILE, RESPAWN_MS, SCORE, WAVE_BREAK_MS, waveSize,
} from "../../game/combat/weapons";
import { AIRCRAFT, damageFor, type AircraftId } from "../../game/aircraft/catalog";
import { DIFFICULTY, TEAM_KILLS, chapterFor, type Difficulty, type DifficultyDef } from "../../game/combat/campaign";
import { arenaCenter, banditSpawn } from "../../game/combat/arena";
import type { Ground } from "../../game/terrain/surface";
import {
  dist, dot, forwardOf, gauss, len, norm, quatFromDir, segmentMinDist, turnToward, v3, type Quat, type V3,
} from "../../game/combat/kinematics";

export type BattleMode = "combat" | "dogfight";

export interface BattleDeps {
  now(): number;
  ground: Ground;
  start: StartLocation;
  mode: BattleMode;
  /** Strike difficulty (default pilot). */
  difficulty?: Difficulty;
  /** Team dogfight: the team (0/1) of a jet owner; absent for every-jet-for-itself. */
  teamOf?: (owner: number) => number;
  /** Missiles per jet (default MISSILE.count). */
  missiles?: number;
  /** Aircraft type of a jet owner (armour, stealth); the fighter when absent. */
  planeOf?: (owner: number) => AircraftId;
  /** Broadcast to everyone in the room. */
  send(m: ServerMsg): void;
  rng?: () => number;
  log?(msg: string): void;
}

interface Jet {
  owner: number;
  crew: number[];
  hp: number;
  alive: boolean;
  /** Has sent at least one state since (re)spawning. */
  seen: boolean;
  deadAt: number;
  ammo: number;
  missiles: number;
  flares: number;
  lastMissile: number;
  lastFlare: number;
  lastGun: number;
  gunBudget: number;
  lock: { target: number; since: number } | null;
  damagers: Map<number, number>;
  hist: SnapshotBuffer;
}

interface Bandit {
  id: number;
  name: string;
  pos: V3;
  dir: V3;
  speed: number;
  bank: number;
  heading: number;
  hp: number;
  alive: boolean;
  deadAt: number;
  target: number | null;
  retarget: number;
  gunUntil: number;
  nextBurst: number;
  missiles: number;
  nextMissile: number;
  evadeUntil: number;
  evade: V3;
  damagers: Map<number, number>;
  hist: SnapshotBuffer;
  q: Quat;
  maxHp: number;
  g: number;
  aim: number;
  leader: boolean;
}

interface Missile {
  id: number;
  /** Launcher: a jet owner slot or a bandit id. */
  by: number;
  target: number;
  pos: V3;
  dir: V3;
  speed: number;
  born: number;
  lost: boolean;
  decoy: V3 | null;
  /** Flare salvos already rolled against. */
  rolled: number;
  /** Pulled off by flares at least once. */
  decoyed: boolean;
}

interface Stats { kills: number; deaths: number; score: number }

const _pose: Pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, throttle: 0, flags: 0 };
const _v = v3(), _w = v3(), _f = v3();

export class Battle {
  readonly jets = new Map<number, Jet>();
  readonly bandits = new Map<number, Bandit>();
  readonly missiles = new Map<number, Missile>();
  readonly stats = new Map<number, Stats>();
  wave = 0;
  readonly waves: number;
  nextWaveAt: number | null = null;
  readonly startAt: number;
  readonly endsAt: number;
  finished = false;
  victory = false;
  /** Team dogfight: the winning team, or null (no teams, or a draw). */
  winner: number | null = null;
  readonly teamKills: [number, number] = [0, 0];
  private readonly diff: DifficultyDef;
  private nextId = ENT_ID_BASE;
  /** Missiles each jet carries in this room. */
  readonly missileLoad: number;
  private last: number;
  private rnd: () => number;

  constructor(private deps: BattleDeps, startAt: number) {
    this.rnd = deps.rng ?? Math.random;
    this.startAt = startAt;
    this.last = deps.now();
    this.diff = DIFFICULTY[deps.difficulty ?? "pilot"];
    this.missileLoad = deps.missiles ?? MISSILE.count;
    this.waves = deps.mode === "combat" ? chapterFor(deps.start).waves : 0;
    this.endsAt = startAt + (deps.mode === "combat" ? COMBAT_TIME_LIMIT_MS : DOGFIGHT_TIME_LIMIT_MS);
    if (deps.mode === "combat") this.nextWaveAt = startAt + 4000;
  }

  // ------------------------------------------------------------ jets

  /** Sync jets with the room: one entry per jet owner, with every player aboard. */
  setJets(list: Array<{ owner: number; crew: number[] }>): void {
    const want = new Set(list.map((j) => j.owner));
    for (const owner of this.jets.keys()) if (!want.has(owner)) this.jets.delete(owner);
    for (const { owner, crew } of list) {
      let j = this.jets.get(owner);
      if (!j) {
        j = {
          owner, crew, hp: JET_HP, alive: true, seen: false, deadAt: 0, ammo: GUN.ammo, missiles: this.missileLoad, flares: FLARES.count,
          lastMissile: 0, lastFlare: 0, lastGun: 0, gunBudget: 0, lock: null, damagers: new Map(), hist: new SnapshotBuffer(),
        };
        this.jets.set(owner, j);
      }
      j.crew = crew;
      for (const s of crew) if (!this.stats.has(s)) this.stats.set(s, { kills: 0, deaths: 0, score: 0 });
    }
  }

  hpOf(owner: number): number {
    return this.jets.get(owner)?.hp ?? JET_HP;
  }

  /** A flight state from a jet's current pilot. */
  jetState(owner: number, t: number, d: StateTuple): void {
    const j = this.jets.get(owner);
    if (!j || this.finished) return;
    const now = this.deps.now();
    if (!j.alive) {
      // a respawn ends the wait once the timer has run (a little slack for clock skew)
      if ((d[9] & FLAG_RESPAWN) && now >= j.deadAt + RESPAWN_MS - 600) this.revive(j);
      else return;
    }
    if (d[9] & FLAG_RESPAWN) j.hist.clear();
    j.hist.push(t, d);
    j.seen = true;
    if (d[9] & FLAG_CRASHED) this.terrainDeath(j);
  }

  private revive(j: Jet): void {
    j.alive = true;
    j.hp = JET_HP;
    j.ammo = GUN.ammo;
    j.missiles = this.missileLoad;
    j.flares = FLARES.count;
    j.lock = null;
    j.damagers.clear();
    j.hist.clear();
  }

  private terrainDeath(j: Jet): void {
    if (!j.alive) return;
    const now = this.deps.now();
    let by: number | null = null, at = 0;
    for (const [who, when] of j.damagers) if (when > at && now - when < KILL_CREDIT_MS) { by = who; at = when; }
    this.killJet(j, by, "terrain");
  }

  private posOf(id: number, t: number, out: Pose): boolean {
    if (id < ENT_ID_BASE) {
      const j = this.jets.get(id);
      return !!j && j.alive && j.seen && j.hist.sample(t, out);
    }
    const b = this.bandits.get(id);
    return !!b && b.alive && b.hist.sample(t, out);
  }

  private velOf(id: number, t: number, out: V3): void {
    if (id < ENT_ID_BASE) {
      const j = this.jets.get(id);
      if (j) j.hist.velocity(t, out); else { out.x = out.y = out.z = 0; }
      return;
    }
    const b = this.bandits.get(id);
    if (b) { out.x = b.dir.x * b.speed; out.y = b.dir.y * b.speed; out.z = b.dir.z * b.speed; } else { out.x = out.y = out.z = 0; }
  }

  /** Can `a` (jet owner or bandit) shoot `b`? No friendly fire in co-op. */
  private hostile(a: number, b: number): boolean {
    if (a === b) return false;
    const aJet = a < ENT_ID_BASE, bJet = b < ENT_ID_BASE;
    if (this.deps.mode === "combat") return aJet !== bJet;
    if (!aJet || !bJet) return false;
    return !this.deps.teamOf || this.deps.teamOf(a) !== this.deps.teamOf(b);
  }

  private targetsFor(a: number): number[] {
    const out: number[] = [];
    for (const j of this.jets.values()) if (j.alive && this.hostile(a, j.owner)) out.push(j.owner);
    for (const b of this.bandits.values()) if (b.alive && this.hostile(a, b.id)) out.push(b.id);
    return out;
  }

  // ------------------------------------------------------------ weapons from players

  /** A gun burst fired at the shooter's time `ts` (lag-compensated against what the shooter saw). */
  gun(owner: number, ts: number): void {
    const j = this.jets.get(owner);
    const now = this.deps.now();
    if (!j || !j.alive || !this.live(now) || j.ammo <= 0) return;
    // bursts are reported at GUN.burstHz; allow a little jitter, never more than that rate on average
    j.gunBudget = Math.min(3, j.gunBudget + ((now - j.lastGun) / 1000) * GUN.burstHz);
    j.lastGun = now;
    if (j.gunBudget < 1) return;
    j.gunBudget -= 1;
    const t = Math.min(now, Math.max(now - 1000, ts));
    if (!j.hist.sample(t, _pose)) return;
    const rounds = Math.min(j.ammo, Math.round(GUN.rate / GUN.burstHz));
    j.ammo -= rounds;
    const origin = v3(_pose.x, _pose.y, _pose.z);
    const fwd = forwardOf([_pose.qx, _pose.qy, _pose.qz, _pose.qw]);
    const sv = v3();
    j.hist.velocity(t, sv);
    this.deps.send({ t: "shots", jet: owner, ts: t });
    this.shoot(owner, origin, fwd, sv, t - INTERP_DELAY_MS, rounds, GUN.spread);
  }

  /** Fires `rounds` along `fwd` from `origin`; targets are sampled at `seen` (+ bullet flight time). */
  private shoot(by: number, origin: V3, fwd: V3, shooterVel: V3, seen: number, rounds: number, spread: number): void {
    const targets = this.targetsFor(by);
    if (!targets.length) return;
    const hits = new Map<number, number>();
    const tofMax = GUN.range / GUN.muzzleSpeed;
    for (let r = 0; r < rounds; r++) {
      const dir = norm(v3(fwd.x + gauss(this.rnd) * spread, fwd.y + gauss(this.rnd) * spread, fwd.z + gauss(this.rnd) * spread));
      const vx = dir.x * GUN.muzzleSpeed + shooterVel.x, vy = dir.y * GUN.muzzleSpeed + shooterVel.y, vz = dir.z * GUN.muzzleSpeed + shooterVel.z;
      for (const id of targets) {
        // quick reject: target far outside gun range at the shot
        if (!this.posOf(id, seen, _pose) || Math.hypot(_pose.x - origin.x, _pose.y - origin.y, _pose.z - origin.z) > GUN.range + 300) continue;
        let px = _pose.x - origin.x, py = _pose.y - origin.y, pz = _pose.z - origin.z;
        const step = 0.025;
        for (let tof = step; tof <= tofMax + 1e-9; tof += step) {
          if (!this.posOf(id, seen + tof * 1000, _pose)) break;
          const bx = vx * tof, by2 = vy * tof - 4.9 * tof * tof, bz = vz * tof;
          const qx = _pose.x - origin.x - bx, qy = _pose.y - origin.y - by2, qz = _pose.z - origin.z - bz;
          if (segmentMinDist(px, py, pz, qx, qy, qz) < GUN.hitRadius) {
            hits.set(id, (hits.get(id) ?? 0) + 1);
            break;
          }
          px = qx; py = qy; pz = qz;
        }
      }
    }
    for (const [id, n] of hits) this.damage(id, by, n * GUN.damage, "gun");
  }

  lock(owner: number, target: number | null): void {
    const j = this.jets.get(owner);
    if (!j || !j.alive) return;
    if (target === null || !this.hostile(owner, target)) { j.lock = null; return; }
    if (j.lock?.target === target) return;
    j.lock = { target, since: this.deps.now() };
  }

  /** Missile launch at a locked target. The server re-checks the geometry with some tolerance. */
  fire(owner: number, target: number): void {
    const j = this.jets.get(owner);
    const now = this.deps.now();
    if (!j || !j.alive || !this.live(now) || j.missiles <= 0 || now - j.lastMissile < MISSILE.cooldown * 1000) return;
    if (!j.lock || j.lock.target !== target || now - j.lock.since < MISSILE.lockTime * 700 * this.lockMul(target)) return;
    if (!j.hist.sample(now, _pose)) return;
    const origin = v3(_pose.x, _pose.y, _pose.z);
    const fwd = forwardOf([_pose.qx, _pose.qy, _pose.qz, _pose.qw]);
    const speed = Math.max(150, _pose.speed);
    const tp: Pose = { ..._pose };
    if (!this.posOf(target, now - INTERP_DELAY_MS, tp)) return;
    const to = v3(tp.x - origin.x, tp.y - origin.y, tp.z - origin.z);
    const d = len(to);
    if (d > MISSILE.lockRange * 1.15 || d < MISSILE.minRange * 0.8) return;
    if (Math.acos(Math.max(-1, Math.min(1, dot(norm(to), fwd)))) > MISSILE.lockCone * 1.4) return;
    j.missiles--;
    j.lastMissile = now;
    this.launch(owner, target, origin, fwd, speed);
  }

  /** Stealth aircraft take longer to lock. */
  private lockMul(target: number): number {
    return target < ENT_ID_BASE ? AIRCRAFT[this.planeOf(target)].lockTime : 1;
  }

  private planeOf(owner: number): AircraftId {
    return this.deps.planeOf?.(owner) ?? "fighter";
  }

  flare(owner: number): void {
    const j = this.jets.get(owner);
    const now = this.deps.now();
    if (!j || !j.alive || j.flares <= 0 || now - j.lastFlare < FLARES.cooldown * 1000) return;
    j.flares--;
    j.lastFlare = now;
    this.deps.send({ t: "flare", jet: owner });
  }

  private launch(by: number, target: number, origin: V3, fwd: V3, speed: number): void {
    const id = this.nextId++;
    const pos = v3(origin.x + fwd.x * 12, origin.y + fwd.y * 12 - 2, origin.z + fwd.z * 12);
    this.missiles.set(id, { id, by, target, pos, dir: v3(fwd.x, fwd.y, fwd.z), speed, born: this.deps.now(), lost: false, decoy: null, rolled: 0, decoyed: false });
    this.deps.send({ t: "launch", id, by, target });
  }

  // ------------------------------------------------------------ damage

  private damage(target: number, by: number, dmg: number, kind: WeaponKind): void {
    const now = this.deps.now();
    if (target < ENT_ID_BASE) {
      const j = this.jets.get(target);
      if (!j || !j.alive) return;
      if (by >= ENT_ID_BASE) dmg = Math.max(1, Math.round(dmg * this.diff.damageTaken));
      dmg = damageFor(this.planeOf(target), dmg);
      j.hp = Math.max(0, j.hp - dmg);
      if (by < ENT_ID_BASE) j.damagers.set(by, now);
      this.deps.send({ t: "hit", target, by, dmg, hp: j.hp, kind });
      if (j.hp <= 0) this.killJet(j, by, kind);
      return;
    }
    const b = this.bandits.get(target);
    if (!b || !b.alive) return;
    b.hp = Math.max(0, b.hp - dmg);
    b.damagers.set(by, now);
    if (b.target === null || this.rnd() < 0.5) b.target = by < ENT_ID_BASE ? by : b.target; // turn on the attacker
    this.deps.send({ t: "hit", target, by, dmg, hp: b.hp, kind });
    if (b.hp <= 0) this.killBandit(b, by, kind);
  }

  private credit(by: number | null, damagers: Map<number, number>): void {
    const now = this.deps.now();
    if (by !== null && by < ENT_ID_BASE) {
      const kj = this.jets.get(by);
      for (const s of kj?.crew ?? []) { const st = this.stats.get(s); if (st) { st.kills++; st.score += SCORE.kill; } }
    }
    for (const [who, when] of damagers) {
      if (who === by || who >= ENT_ID_BASE || now - when > KILL_CREDIT_MS) continue;
      for (const s of this.jets.get(who)?.crew ?? []) { const st = this.stats.get(s); if (st) st.score += SCORE.assist; }
    }
  }

  private killJet(j: Jet, by: number | null, kind: WeaponKind): void {
    if (!j.alive) return;
    j.alive = false;
    j.hp = 0;
    j.deadAt = this.deps.now();
    j.lock = null;
    for (const s of j.crew) { const st = this.stats.get(s); if (st) { st.deaths++; st.score += SCORE.death; } }
    this.credit(by, j.damagers);
    j.damagers.clear();
    this.deps.send({ t: "kill", victim: j.owner, by, kind });
    if (this.deps.mode === "dogfight" && by !== null && by < ENT_ID_BASE) {
      if (this.deps.teamOf) {
        const team = this.deps.teamOf(by);
        this.teamKills[team]++;
        if (this.teamKills[team] >= TEAM_KILLS) { this.winner = team; this.finish(true); }
      } else {
        const kills = Math.max(0, ...(this.jets.get(by)?.crew ?? []).map((s) => this.stats.get(s)?.kills ?? 0));
        if (kills >= DOGFIGHT_KILLS) this.finish(true);
      }
    }
  }

  private killBandit(b: Bandit, by: number | null, kind: WeaponKind): void {
    if (!b.alive) return;
    b.alive = false;
    b.deadAt = this.deps.now();
    this.credit(by, b.damagers);
    this.deps.send({ t: "kill", victim: b.id, by, kind });
  }

  // ------------------------------------------------------------ simulation

  private live(now: number): boolean {
    return !this.finished && now >= this.startAt;
  }

  tick(): void {
    const now = this.deps.now();
    const dt = Math.min(0.2, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.finished) return;
    if (now >= this.endsAt) {
      if (this.deps.teamOf && this.teamKills[0] !== this.teamKills[1]) this.winner = this.teamKills[0] > this.teamKills[1] ? 0 : 1;
      this.finish(this.deps.mode === "dogfight");
      return;
    }
    if (!this.live(now) || dt <= 0) return;
    if (this.deps.mode === "combat") this.waves_(now);
    for (const b of this.bandits.values()) {
      if (b.alive) this.flyBandit(b, now, dt);
      else if (now - b.deadAt > 3000) this.bandits.delete(b.id);
    }
    const sub = 4;
    for (const m of [...this.missiles.values()]) for (let i = 0; i < sub && this.missiles.has(m.id); i++) this.flyMissile(m, now, dt / sub);
  }

  private waves_(now: number): void {
    const alive = [...this.bandits.values()].some((b) => b.alive);
    if (this.nextWaveAt === null && !alive) {
      if (this.wave > 0) for (const st of this.stats.values()) st.score += SCORE.wave;
      if (this.wave >= this.waves) { this.finish(true); return; }
      this.nextWaveAt = now + WAVE_BREAK_MS;
    }
    if (this.nextWaveAt !== null && now >= this.nextWaveAt) {
      this.nextWaveAt = null;
      this.wave++;
      const n = waveSize(this.wave, this.jets.size, this.diff);
      const lead = this.wave === this.waves;
      for (let i = 0; i < n; i++) this.spawnBandit(i, n + (lead ? 1 : 0), false);
      if (lead) this.spawnBandit(n, n + 1, true);
      this.deps.send({ t: "wave", wave: this.wave, waves: this.waves, count: n + (lead ? 1 : 0) });
      this.deps.log?.(`battle: wave ${this.wave} with ${n} bandits`);
    }
  }

  private spawnBandit(i: number, n: number, leader: boolean): void {
    const s = banditSpawn(this.deps.ground, this.deps.start, i, n, this.wave);
    const id = this.nextId++;
    const dir = v3(Math.sin(s.heading), 0, -Math.cos(s.heading));
    const d = this.diff;
    const hp = Math.round(BANDIT.hp * d.hp * (leader ? LEADER.hp : 1));
    const b: Bandit = {
      id, name: leader ? chapterFor(this.deps.start).leader : `${HOSTILE_FORCE.callsigns[(id + this.wave) % HOSTILE_FORCE.callsigns.length]} ${i + 1}`,
      pos: v3(s.x, s.y, s.z), dir, speed: BANDIT.cruise, bank: 0, heading: s.heading, hp, maxHp: hp, alive: true, deadAt: 0,
      target: null, retarget: 0, gunUntil: 0, nextBurst: 0,
      missiles: leader ? LEADER.missiles : BANDIT.missiles(this.wave, d), nextMissile: this.deps.now() + 8000 + i * 1500,
      evadeUntil: 0, evade: v3(), damagers: new Map(), hist: new SnapshotBuffer(), q: quatFromDir(dir, 0),
      g: BANDIT.g(this.wave, d) + (leader ? LEADER.g : 0), aim: BANDIT.aimError(this.wave, d) * (leader ? LEADER.aim : 1), leader,
    };
    this.bandits.set(id, b);
    this.recordBandit(b, this.deps.now());
  }

  private recordBandit(b: Bandit, now: number): void {
    b.hist.push(now, [b.pos.x, b.pos.y, b.pos.z, b.q[0], b.q[1], b.q[2], b.q[3], b.speed, 0.8, (b.alive ? 0 : FLAG_CRASHED) | (b.leader ? FLAG_LEADER : 0)]);
  }

  /** AI: pick a target, lead-pursue it, avoid terrain, break away from missiles, shoot. */
  private flyBandit(b: Bandit, now: number, dt: number): void {
    const g = this.deps.ground;
    if (now >= b.retarget) {
      b.retarget = now + 1500;
      let best: number | null = null, bd = 30000;
      for (const j of this.jets.values()) {
        if (!j.alive || !j.seen || !j.hist.sample(now, _pose)) continue;
        // prefer whoever is shooting at us
        const d = Math.hypot(_pose.x - b.pos.x, _pose.y - b.pos.y, _pose.z - b.pos.z) * (b.damagers.has(j.owner) ? 0.6 : 1);
        if (d < bd) { bd = d; best = j.owner; }
      }
      b.target = best;
    }
    // missile threat: break perpendicular to the missile's line of sight, pop flares
    for (const m of this.missiles.values()) {
      if (m.target !== b.id || m.lost || m.decoy) continue;
      const d = dist(m.pos, b.pos);
      if (d < 4200 && now > b.evadeUntil) {
        b.evadeUntil = now + 2800;
        const lx = m.pos.x - b.pos.x, lz = m.pos.z - b.pos.z;
        const side = this.rnd() < 0.5 ? 1 : -1;
        b.evade = norm(v3(-lz * side, b.pos.y - g.heightAt(b.pos.x, b.pos.z) > 1800 ? -0.35 : 0.3, lx * side));
        if (this.rnd() < 0.55) { m.decoy = v3(b.pos.x, b.pos.y - 30, b.pos.z); this.deps.send({ t: "flare", jet: b.id }); }
      }
    }
    const want = v3();
    let hasTarget = false;
    if (now < b.evadeUntil) {
      want.x = b.evade.x; want.y = b.evade.y; want.z = b.evade.z;
    } else if (b.target !== null && this.posOf(b.target, now, _pose)) {
      hasTarget = true;
      this.velOf(b.target, now, _v);
      const d = Math.hypot(_pose.x - b.pos.x, _pose.y - b.pos.y, _pose.z - b.pos.z);
      const lead = Math.min(2.2, d / (b.speed + 250)) * 0.85;
      want.x = _pose.x + _v.x * lead - b.pos.x;
      want.y = _pose.y + _v.y * lead - b.pos.y;
      want.z = _pose.z + _v.z * lead - b.pos.z;
      norm(want);
    } else {
      const c = arenaCenter(g, this.deps.start);
      want.x = c.x - b.pos.x; want.z = c.z - b.pos.z; want.y = 0;
      norm(want);
    }
    // terrain: look ahead along the flight path; pull up hard when anything is close
    const agl = b.pos.y - g.heightAt(b.pos.x, b.pos.z);
    let pull = agl < BANDIT.minAgl ? 0.65 : 0;
    for (let s = 1; s <= 7; s++) {
      const px = b.pos.x + b.dir.x * b.speed * s, pz = b.pos.z + b.dir.z * b.speed * s, py = b.pos.y + b.dir.y * b.speed * s;
      if (py < g.heightAt(px, pz) + BANDIT.minAgl * 0.8) { pull = Math.max(pull, 0.75 - s * 0.05); break; }
    }
    if (pull > 0) { want.y = Math.max(want.y, pull); norm(want); }
    if (b.pos.y > BANDIT.ceiling) { want.y = Math.min(want.y, -0.15); norm(want); }

    const gLim = b.g * 9.81;
    const prevHeading = b.heading;
    const angleLeft = turnToward(b.dir, want, (gLim / Math.max(120, b.speed)) * dt);
    b.heading = Math.atan2(b.dir.x, -b.dir.z);
    const targetSpeed = (hasTarget && angleLeft < 0.4 ? BANDIT.dash : BANDIT.cruise) - Math.min(60, angleLeft * 60);
    b.speed += Math.max(-25 * dt, Math.min(18 * dt, targetSpeed - b.speed)) - 9.81 * b.dir.y * dt * 0.6;
    b.speed = Math.max(150, Math.min(340, b.speed));
    let dh = b.heading - prevHeading;
    if (dh > Math.PI) dh -= 2 * Math.PI;
    if (dh < -Math.PI) dh += 2 * Math.PI;
    const bankWant = Math.max(-1.35, Math.min(1.35, Math.atan((b.speed * (dh / dt)) / 9.81)));
    b.bank += (bankWant - b.bank) * Math.min(1, dt * 3);
    b.pos.x += b.dir.x * b.speed * dt;
    b.pos.y += b.dir.y * b.speed * dt;
    b.pos.z += b.dir.z * b.speed * dt;
    b.q = quatFromDir(b.dir, b.bank);
    this.recordBandit(b, now);
    if (b.pos.y < g.heightAt(b.pos.x, b.pos.z) + 4) {
      let by: number | null = null, at = 0;
      for (const [who, when] of b.damagers) if (when > at && now - when < KILL_CREDIT_MS) { by = who; at = when; }
      this.killBandit(b, by, "terrain");
      return;
    }
    if (!hasTarget || b.target === null || !this.posOf(b.target, now, _pose)) return;
    const to = v3(_pose.x - b.pos.x, _pose.y - b.pos.y, _pose.z - b.pos.z);
    const d = len(to);
    const off = Math.acos(Math.max(-1, Math.min(1, dot(norm(to), b.dir))));
    // guns: short bursts inside range with the target near the nose
    if (d < BANDIT.gunRange && off < 0.1 && now >= b.nextBurst) {
      b.nextBurst = now + 100;
      if (b.gunUntil < now) b.gunUntil = now + 900 + this.rnd() * 600;
      this.deps.send({ t: "shots", jet: b.id, ts: now });
      _f.x = b.dir.x; _f.y = b.dir.y; _f.z = b.dir.z;
      _w.x = b.dir.x * b.speed; _w.y = b.dir.y * b.speed; _w.z = b.dir.z * b.speed;
      this.shoot(b.id, b.pos, _f, _w, now, 1, b.aim);
      if (now > b.gunUntil) b.nextBurst = now + 1400 + this.rnd() * 1200;
    }
    // missiles: rarer, from further out, needs the target in front
    if (b.missiles > 0 && now >= b.nextMissile && d > 1500 && d < 6000 && off < 0.35) {
      b.missiles--;
      b.nextMissile = now + 9000 + this.rnd() * 6000;
      this.launch(b.id, b.target, b.pos, b.dir, b.speed);
    }
  }

  private flyMissile(m: Missile, now: number, dt: number): void {
    const g = this.deps.ground;
    const age = (now - m.born) / 1000;
    if (age < MISSILE.boost) m.speed = Math.min(MISSILE.topSpeed, m.speed + MISSILE.accel * dt);
    else m.speed *= 1 - MISSILE.drag * dt;
    // flares: each new salvo from the target gets one roll
    if (!m.decoy && !m.lost && m.target < ENT_ID_BASE) {
      const j = this.jets.get(m.target);
      if (j && j.lastFlare > m.rolled && now - j.lastFlare < FLARES.window * 1000) {
        m.rolled = j.lastFlare;
        if (this.rnd() < FLARES.decoyChance && j.hist.sample(now, _pose)) { m.decoy = v3(_pose.x, _pose.y - 40, _pose.z); m.decoyed = true; }
      }
    }
    let tx = 0, ty = 0, tz = 0, tracking = false;
    if (m.decoy) {
      m.decoy.y -= 30 * dt;
      tx = m.decoy.x; ty = m.decoy.y; tz = m.decoy.z;
      tracking = true;
    } else if (!m.lost && this.posOf(m.target, now, _pose)) {
      this.velOf(m.target, now, _v);
      const d = Math.hypot(_pose.x - m.pos.x, _pose.y - m.pos.y, _pose.z - m.pos.z);
      const lead = Math.min(3, d / Math.max(200, m.speed));
      tx = _pose.x + _v.x * lead; ty = _pose.y + _v.y * lead; tz = _pose.z + _v.z * lead;
      tracking = true;
    }
    if (tracking) {
      const want = norm(v3(tx - m.pos.x, ty - m.pos.y, tz - m.pos.z));
      if (Math.acos(Math.max(-1, Math.min(1, dot(want, m.dir)))) > MISSILE.seekerCone) m.lost = true;
      else turnToward(m.dir, want, ((MISSILE.maxG * 9.81) / Math.max(150, m.speed)) * dt);
    }
    const ox = m.pos.x, oy = m.pos.y, oz = m.pos.z;
    m.pos.x += m.dir.x * m.speed * dt;
    m.pos.y += m.dir.y * m.speed * dt;
    m.pos.z += m.dir.z * m.speed * dt;
    // proximity fuse against the target (and, in a dogfight, anyone else hostile in the way)
    if (!m.decoy && this.posOf(m.target, now, _pose)) {
      const dmin = segmentMinDist(ox - _pose.x, oy - _pose.y, oz - _pose.z, m.pos.x - _pose.x, m.pos.y - _pose.y, m.pos.z - _pose.z);
      if (dmin < MISSILE.fuse) {
        const dmg = Math.round(MISSILE.damage * (1 - 0.5 * (dmin / MISSILE.fuse)));
        this.detonate(m, "hit");
        this.damage(m.target, m.by, dmg, "missile");
        return;
      }
    }
    if (m.decoy && dist(m.pos, m.decoy) < 30) { this.detonate(m, "decoy"); return; }
    const why = m.decoyed ? "decoy" : m.lost ? "evaded" : null;
    if (m.pos.y < g.heightAt(m.pos.x, m.pos.z)) this.detonate(m, why ?? "ground");
    else if (age > MISSILE.life || (age > MISSILE.boost && m.speed < 260)) this.detonate(m, why ?? "fuel");
  }

  private detonate(m: Missile, why: MissileEnd): void {
    this.missiles.delete(m.id);
    this.deps.send({ t: "mdone", id: m.id, x: Math.round(m.pos.x), y: Math.round(m.pos.y), z: Math.round(m.pos.z), hit: why === "hit", why });
  }

  private finish(victory: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.victory = victory;
    this.missiles.clear();
  }

  // ------------------------------------------------------------ outputs

  /** Bandits and missiles for the snapshot. */
  entities(now: number): EntEntry[] {
    const out: EntEntry[] = [];
    const r1 = (v: number) => Math.round(v * 10) / 10, r4 = (v: number) => Math.round(v * 10000) / 10000;
    for (const b of this.bandits.values()) {
      const smoke = b.hp < b.maxHp * 0.5 ? FLAG_SMOKE : 0;
      const flags = (b.alive ? 0 : FLAG_CRASHED) | smoke | (b.leader ? FLAG_LEADER : 0);
      // hp on the wire is a percentage, so leaders and every difficulty read the same on the HUD
      out.push([b.id, ENT_BANDIT, r1(b.pos.x), r1(b.pos.y), r1(b.pos.z), r4(b.q[0]), r4(b.q[1]), r4(b.q[2]), r4(b.q[3]), r1(b.speed), 0.8, flags, Math.ceil((b.hp / b.maxHp) * 100)]);
    }
    for (const m of this.missiles.values()) {
      const q = quatFromDir(m.dir, 0);
      const burning = (now - m.born) / 1000 < MISSILE.boost ? 1 : 0;
      out.push([m.id, ENT_MISSILE, r1(m.pos.x), r1(m.pos.y), r1(m.pos.z), r4(q[0]), r4(q[1]), r4(q[2]), r4(q[3]), r1(m.speed), burning, 0, m.target]);
    }
    return out;
  }

  get banditsAlive(): number {
    let n = 0;
    for (const b of this.bandits.values()) if (b.alive) n++;
    return n;
  }

  /** Per-player rows (names filled in by the room), best first. */
  rows(players: Array<{ slot: number; name: string; color: number; jet: number }>): BattleRow[] {
    return players
      .map((p) => {
        const s = this.stats.get(p.slot) ?? { kills: 0, deaths: 0, score: 0 };
        const team = this.deps.teamOf && this.jets.has(p.jet) ? this.deps.teamOf(p.jet) : -1;
        return { slot: p.slot, name: p.name, color: p.color, jet: p.jet, team, kills: s.kills, deaths: s.deaths, score: s.score };
      })
      .sort((a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths);
  }

  /** Ammunition left for a jet (for tests and the HUD's sanity). */
  ammoOf(owner: number): { ammo: number; missiles: number; flares: number } | null {
    const j = this.jets.get(owner);
    return j ? { ammo: j.ammo, missiles: j.missiles, flares: j.flares } : null;
  }

  isAlive(owner: number): boolean {
    return this.jets.get(owner)?.alive ?? false;
  }
}
