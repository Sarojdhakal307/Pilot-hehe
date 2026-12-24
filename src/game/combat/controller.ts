import * as THREE from "three";
import { JetModel } from "../aircraft/jetModel";
import { INTERP_DELAY_MS, type Pose } from "../net/interp";
import { FLAG_CRASHED, FLAG_SMOKE } from "../net/protocol";
import type { NetClient } from "../net/client";
import type { AudioSystem } from "../audio/audio";
import { CombatFx } from "./effects";
import { ENT_BANDIT, ENT_ID_BASE, ENT_MISSILE, FLAG_LEADER, FLARES, GUN, HOSTILE_FORCE, JET_HP, MISSILE, RESPAWN_MS } from "./weapons";
import { DOGFIGHT_KILLS } from "./weapons";
import { TEAMS, TEAM_KILLS, chapterFor } from "./campaign";
import type { CombatMarker, CombatTelemetry, MapContact, MissileTrack } from "../types";
import { AIRCRAFT, Pattern, type SkinDef } from "../aircraft/catalog";

export type BattleKind = "combat" | "dogfight";
export type { CombatMarker, CombatTelemetry };

export interface CombatHost {
  net: NetClient;
  audio: AudioSystem;
  popup(text: string, kind: "bonus" | "combo" | "warn"): void;
  shake(amount: number): void;
  flash(amount: number): void;
  /** Rendered pose of another player's jet (owner slot). */
  remotePose(slot: number): { pos: THREE.Vector3; quat: THREE.Quaternion } | null;
  /** Our jet as rendered (also when riding in the back seat). */
  own(): { pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3; alive: boolean };
  /** The server says our jet was destroyed. */
  shotDown(by: number | null): void;
  nameOf(id: number): string;
}

/** hp is a percentage (0..100) as sent by the server. */
interface BanditJet { id: number; jet: JetModel; pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3; has: boolean; crashed: boolean; live: boolean; hp: number; leader: boolean }

const _pose: Pose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, throttle: 0, flags: 0 };
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _f = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3();
const _vel = { x: 0, y: 0, z: 0 };
const NO_SURFACES = { aileron: 0, elevator: 0, rudder: 0 };
const MAX_MARKERS = 20;
const TALON_SKIN: SkinDef = { id: "midnight", name: "Black Talon", pattern: Pattern.Splinter, colors: [0x3a3f46, 0x23272c, 0x4d535b], metalness: 0.35, roughness: 0.5 };
const TALON_LEADER_SKIN: SkinDef = { id: "midnight", name: "Talon leader", pattern: Pattern.Solid, colors: [0x1b1d21, 0x1b1d21, 0x1b1d21], metalness: 0.6, roughness: 0.25 };
/** Friendly jets get a HUD marker inside this range (enemies always do). */
const FRIEND_MARKER_RANGE = 12000;

/**
 * Everything combat on the browser side: AI jets and missiles on screen (from snapshots), the
 * weapons seat (target selection, radar lock, gun, missiles, flares), warnings and HUD data.
 * The server decides hits; this only predicts what's needed to feel immediate (tracers, sounds).
 */
export class CombatController {
  readonly group = new THREE.Group();
  readonly fx: CombatFx;
  readonly markers: CombatMarker[] = [];
  readonly tm: CombatTelemetry = {
    active: false, mode: "combat", hp: JET_HP, alive: true, respawnIn: 0, ammo: GUN.ammo, missiles: MISSILE.count, flares: FLARES.count,
    weapons: true, lock: "none", lockProgress: 0, targetName: "", targetDist: 0, warning: 0, warnBearing: 0,
    bore: { x: 0, y: 0, visible: false }, pipper: { x: 0, y: 0, visible: false }, hitMarker: 0, damage: 0, status: "", gunSolution: false,
    missileLoad: MISSILE.count, shots: [],
  };
  private shotPool: MissileTrack[] = Array.from({ length: 6 }, () => ({ id: -1, x: 0, y: 0, visible: false, target: "", dist: 0, tti: 0 }));
  private bandits = new Map<number, BanditJet>();
  private launches = new Map<number, { by: number; target: number }>();
  private target: number | null = null;
  private sentLock: number | null = null;
  private lockT = 0;
  private gunAcc = 0;
  private lastMissile = -99;
  private lastFlare = -99;
  private time = 0;
  private deadAt = 0;
  private offs: Array<() => void> = [];
  private toneState: "none" | "seek" | "locked" = "none";

  constructor(private host: CombatHost, fx: CombatFx) {
    this.fx = fx;
    this.group.add(fx.group);
    for (let i = 0; i < MAX_MARKERS; i++) this.markers.push({ id: -1, kind: "bandit", name: "", x: 0, y: 0, visible: false, dist: 0, hp: 0, target: false, locked: false });
  }

  get active(): boolean {
    return this.tm.active;
  }

  start(mode: BattleKind): void {
    this.stop();
    const tm = this.tm;
    tm.active = true;
    tm.mode = mode;
    tm.status = "";
    this.rearm();
    const net = this.host.net;
    const mine = () => net.jetSlot;
    this.offs.push(
      net.events.on("shots", ({ jet }) => {
        if (jet === mine()) return; // our own tracers are drawn when we fire
        const p = this.poseOf(jet);
        if (!p) return;
        _f.set(0, 0, -1).applyQuaternion(p.quat);
        this.velOf(jet, _w);
        this.fx.gun(p.pos, _f, _w, jet >= ENT_ID_BASE ? 1 : 2);
        if (p.pos.distanceTo(this.host.own().pos) < 2500) this.host.audio.gunDistant(p.pos.distanceTo(this.host.own().pos));
      }),
      net.events.on("hit", ({ target, by, hp }) => {
        if (target === mine()) {
          tm.hp = hp;
          tm.damage = 1;
          this.host.shake(0.8);
          this.host.flash(0.15);
          this.host.audio.hitTaken();
          return;
        }
        const p = this.poseOf(target);
        if (p) this.fx.sparks(p.pos, by === mine() ? 8 : 4);
        if (by === mine()) { tm.hitMarker = 1; this.host.audio.hitConfirm(); }
      }),
      net.events.on("kill", ({ victim, by, kind }) => {
        const p = this.poseOf(victim);
        if (p && victim !== mine()) this.fx.explode(p.pos);
        if (victim === mine()) { this.deadAt = this.time; tm.alive = false; tm.hp = 0; this.host.shotDown(by); return; }
        if (by === mine()) this.host.popup(kind === "missile" ? "SPLASH ONE" : "KILL", "combo");
        if (victim === this.target) this.dropTarget();
      }),
      net.events.on("launch", ({ id, by, target }) => {
        this.launches.set(id, { by, target });
        const p = this.poseOf(by);
        if (p) { _f.set(0, 0, -1).applyQuaternion(p.quat); this.fx.launchFlash(p.pos, _f); }
        if (by === mine()) this.host.popup(`FOX THREE → ${this.host.nameOf(target).toUpperCase()}`, "bonus");
        if (target === mine()) this.host.popup("MISSILE LAUNCH", "warn");
      }),
      net.events.on("mdone", ({ id, x, y, z, hit, why }) => {
        const l = this.launches.get(id);
        this.launches.delete(id);
        _v.set(x, y, z);
        if (hit) this.fx.explode(_v); else this.fx.fizzle(_v);
        if (!l) return;
        const name = this.host.nameOf(l.target).toUpperCase();
        if (l.by === mine()) {
          if (hit) this.host.popup(`MISSILE HIT · ${name}`, "combo");
          else this.host.popup(why === "decoy" ? `MISSED · ${name} FLARED` : why === "evaded" ? `MISSED · ${name} OUTTURNED IT` : why === "ground" ? "MISSED · HIT THE GROUND" : "MISSED · OUT OF RANGE", "warn");
        } else if (l.target === mine() && !hit) this.host.popup(why === "decoy" ? "MISSILE DECOYED" : "MISSILE DEFEATED", "bonus");
      }),
      net.events.on("bstat", (b) => {
        if (mode === "combat") {
          tm.status = b.wave === 0 ? "STAND BY" : b.bandits > 0 ? `WAVE ${b.wave}/${b.waves} · ${b.bandits} BANDIT${b.bandits === 1 ? "" : "S"} LEFT`
            : b.wave >= b.waves ? "SKY CLEAR" : `WAVE ${b.wave}/${b.waves} CLEAR · NEXT WAVE INBOUND`;
        } else if (b.teamKills) {
          tm.status = `${TEAMS[0].name.toUpperCase()} ${b.teamKills[0]}  –  ${b.teamKills[1]} ${TEAMS[1].name.toUpperCase()} · FIRST TO ${TEAM_KILLS}`;
        } else {
          const me = b.board.find((r) => r.slot === net.slot);
          const top = b.board.reduce((m, r) => Math.max(m, r.kills), 0);
          tm.status = `KILLS ${me?.kills ?? 0} · LEADER ${top} · FIRST TO ${DOGFIGHT_KILLS}`;
        }
      }),
      net.events.on("flare", ({ jet }) => {
        const p = this.poseOf(jet);
        if (!p) return;
        _f.set(0, 0, -1).applyQuaternion(p.quat);
        this.velOf(jet, _w);
        this.fx.flares(p.pos, _w, _f);
      }),
    );
  }

  stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.tm.active = false;
    this.dropTarget();
    this.launches.clear();
    for (const b of this.bandits.values()) { this.group.remove(b.jet.group); b.jet.dispose(); }
    this.bandits.clear();
    this.fx.clear();
    for (const m of this.markers) m.id = -1;
    this.host.audio.setLockTone("none");
    this.host.audio.setMissileWarning(0);
    this.toneState = "none";
  }

  /** Fresh jet: full ammunition (matches the server on respawn). */
  rearm(): void {
    const tm = this.tm;
    tm.hp = JET_HP;
    tm.alive = true;
    tm.ammo = GUN.ammo;
    tm.missileLoad = this.host.net.room?.missiles ?? MISSILE.count;
    tm.missiles = tm.missileLoad;
    tm.flares = FLARES.count;
    tm.respawnIn = 0;
    this.dropTarget();
  }

  private dropTarget(): void {
    this.target = null;
    this.lockT = 0;
    if (this.sentLock !== null) { this.host.net.lock(null); this.sentLock = null; }
  }

  // ------------------------------------------------------------ positions

  private poseOf(id: number): { pos: THREE.Vector3; quat: THREE.Quaternion } | null {
    if (id === this.host.net.jetSlot) { const o = this.host.own(); return { pos: o.pos, quat: o.quat }; }
    if (id >= ENT_ID_BASE) { const b = this.bandits.get(id); return b?.has ? { pos: b.pos, quat: b.quat } : null; }
    return this.host.remotePose(id);
  }

  private velOf(id: number, out: THREE.Vector3): THREE.Vector3 {
    if (id === this.host.net.jetSlot) return out.copy(this.host.own().vel);
    if (id >= ENT_ID_BASE) { const b = this.bandits.get(id); return b ? out.copy(b.vel) : out.set(0, 0, 0); }
    const st = this.host.net.players.get(id);
    if (st && st.buffer.velocity(this.host.net.serverNow() - INTERP_DELAY_MS, _vel)) return out.set(_vel.x, _vel.y, _vel.z);
    return out.set(0, 0, 0);
  }

  /** Is another jet (owner slot) on our side? Co-op: everyone. Team dogfight: our team. Free-for-all: nobody. */
  friendly(slot: number): boolean {
    const net = this.host.net, room = net.room;
    if (!room || slot === net.jetSlot) return true;
    if (room.mode !== "dogfight") return true;
    if (!room.teams) return false;
    const team = (s: number) => room.players.find((p) => p.slot === s)?.team ?? -1;
    return team(slot) === team(net.jetSlot);
  }

  /** Ids we may shoot: bandits in co-op, the other team (or everyone) in a dogfight. */
  private hostiles(out: number[]): number[] {
    out.length = 0;
    if (this.tm.mode === "combat") {
      for (const b of this.bandits.values()) if (b.live) out.push(b.id);
    } else {
      const net = this.host.net, mine = net.jetSlot;
      for (const p of net.room?.players ?? []) {
        if (p.crewOf !== null || p.slot === mine || this.friendly(p.slot)) continue;
        const st = net.players.get(p.slot);
        if (st && st.hp > 0 && this.host.remotePose(p.slot)) out.push(p.slot);
      }
    }
    return out;
  }
  private hostileIds: number[] = [];

  /** Living friendly jets (owner slots), not counting ours. */
  private friends(out: number[]): number[] {
    out.length = 0;
    const net = this.host.net, mine = net.jetSlot;
    for (const p of net.room?.players ?? []) {
      if (p.crewOf !== null || p.slot === mine || !this.friendly(p.slot)) continue;
      const st = net.players.get(p.slot);
      if (st && st.hp > 0 && this.host.remotePose(p.slot)) out.push(p.slot);
    }
    return out;
  }
  private friendIds: number[] = [];

  /** Bandit name: the leader carries the chapter's leader title. */
  banditName(id: number): string | null {
    const b = this.bandits.get(id);
    if (!b?.leader) return null;
    const room = this.host.net.room;
    return room ? chapterFor(room.start).leader : "Talon Lead";
  }

  /** Everything worth a dot on the map: enemy jets/bandits and missiles in flight (friends come from the engine). */
  contacts(out: MapContact[]): void {
    if (!this.tm.active) return;
    for (const b of this.bandits.values()) {
      if (!b.live || !b.has) continue;
      out.push({ id: b.id, x: b.pos.x, z: b.pos.z, heading: Math.atan2(b.vel.x, -b.vel.z), kind: b.leader ? "leader" : "enemy", name: this.host.nameOf(b.id), color: 0xff4a3d });
    }
    const net = this.host.net, t = net.serverNow() - INTERP_DELAY_MS;
    for (const [id, l] of this.launches) {
      const e = net.entities.get(id);
      if (!e || !e.buffer.sample(t, _pose)) continue;
      out.push({ id, x: _pose.x, z: _pose.z, heading: 0, kind: l.target === net.jetSlot ? "threat" : "missile", name: "", color: 0xffa31a });
    }
  }

  // ------------------------------------------------------------ actions (weapons seat)

  cycleTarget(): void {
    if (!this.tm.weapons || !this.tm.alive) return;
    const own = this.host.own();
    _f.set(0, 0, -1).applyQuaternion(own.quat);
    const list = this.hostiles(this.hostileIds)
      .map((id) => {
        const p = this.poseOf(id)!;
        _v.subVectors(p.pos, own.pos);
        const d = _v.length();
        return { id, d, ang: Math.acos(Math.min(1, Math.max(-1, _v.dot(_f) / Math.max(1, d)))) };
      })
      .filter((c) => c.d < MISSILE.lockRange * 1.6)
      .sort((a, b) => a.ang - b.ang);
    if (!list.length) { this.dropTarget(); return; }
    const i = list.findIndex((c) => c.id === this.target);
    this.setTarget(list[(i + 1) % list.length].id);
    this.host.audio.click();
  }

  private setTarget(id: number | null): void {
    if (id === this.target) return;
    this.target = id;
    this.lockT = 0;
    if (id !== this.sentLock) { this.host.net.lock(id); this.sentLock = id; }
  }

  fireMissile(): void {
    const tm = this.tm;
    if (!tm.weapons || !tm.alive || this.time - this.lastMissile < MISSILE.cooldown) return;
    if (tm.missiles <= 0) { this.host.popup(tm.missileLoad ? "NO MISSILES LEFT · USE THE GUN (J)" : "GUNS ONLY IN THIS ROOM", "warn"); return; }
    if (tm.lock !== "locked" || this.target === null) {
      this.host.popup(tm.lock === "seek" ? "LOCKING… KEEP IT IN THE BOX" : this.target === null ? "NO TARGET · TURN TOWARD A RED BOX" : "NO LOCK · PUT THE TARGET NEAR YOUR NOSE", "warn");
      return;
    }
    this.lastMissile = this.time;
    tm.missiles--;
    this.host.net.fire(this.target);
    this.host.audio.missileLaunch();
    this.host.shake(0.3);
  }

  dropFlares(): void {
    const tm = this.tm;
    if (!tm.alive || tm.flares <= 0 || this.time - this.lastFlare < FLARES.cooldown) return;
    this.lastFlare = this.time;
    tm.flares--;
    this.host.net.flare();
    this.host.audio.flare();
  }

  // ------------------------------------------------------------ per frame

  update(dt: number, fire: boolean, weapons: boolean, cam: THREE.PerspectiveCamera, vw: number, vh: number, night: number): void {
    const tm = this.tm;
    if (!tm.active) return;
    this.time += dt;
    tm.weapons = weapons;
    const net = this.host.net, own = this.host.own();
    const mine = net.jetSlot;
    // health from the snapshots (the server is the authority)
    const st = net.players.get(mine);
    if (st && tm.alive) tm.hp = st.hp;
    tm.alive = own.alive && tm.alive;
    if (!tm.alive) tm.respawnIn = Math.max(0, RESPAWN_MS / 1000 - (this.time - this.deadAt));
    tm.hitMarker = Math.max(0, tm.hitMarker - dt * 3);
    tm.damage = Math.max(0, tm.damage - dt * 1.5);

    this.updateBandits(dt, cam, night);
    this.updateMissiles(dt, cam.position);

    // damage smoke on hurt player jets (ours included)
    for (const p of net.room?.players ?? []) {
      if (p.crewOf !== null) continue;
      const s = net.players.get(p.slot);
      if (!s || s.hp >= 50 || s.hp <= 0) continue;
      const pose = p.slot === mine ? { pos: own.pos, quat: own.quat } : this.host.remotePose(p.slot);
      if (!pose) continue;
      _v.set(0, 0.4, 7).applyQuaternion(pose.quat).add(pose.pos);
      _up.set(0, 1, 0).applyQuaternion(pose.quat);
      this.fx.damageSmoke(p.slot, _v, _up, s.hp < 25 ? 1 : 0.6, dt);
    }

    _f.set(0, 0, -1).applyQuaternion(own.quat);
    const hostiles = this.hostiles(this.hostileIds);

    // target keeping and radar lock (weapons seat only; the pilot still sees the markers)
    if (weapons && tm.alive) {
      if (this.target !== null && !hostiles.includes(this.target)) this.dropTarget();
      if (this.target === null) {
        // auto-select whatever is closest to the nose inside the radar cone
        let best: number | null = null, bestAng = MISSILE.lockCone;
        for (const id of hostiles) {
          const p = this.poseOf(id);
          if (!p) continue;
          _v.subVectors(p.pos, own.pos);
          const d = _v.length();
          if (d > MISSILE.lockRange) continue;
          const ang = Math.acos(Math.min(1, Math.max(-1, _v.dot(_f) / Math.max(1, d))));
          if (ang < bestAng) { bestAng = ang; best = id; }
        }
        if (best !== null) this.setTarget(best);
      }
    } else if (this.target !== null) this.dropTarget();

    let lock: CombatTelemetry["lock"] = "none";
    tm.targetName = "";
    tm.targetDist = 0;
    tm.pipper.visible = false;
    if (this.target !== null) {
      const p = this.poseOf(this.target);
      if (p) {
        _v.subVectors(p.pos, own.pos);
        const d = _v.length();
        const ang = Math.acos(Math.min(1, Math.max(-1, _v.dot(_f) / Math.max(1, d))));
        const inCone = ang < MISSILE.lockCone && d < MISSILE.lockRange && d > MISSILE.minRange;
        const need = this.lockNeed(this.target);
        this.lockT = inCone ? Math.min(need, this.lockT + dt) : Math.max(0, this.lockT - dt * 2);
        lock = this.lockT >= need ? "locked" : inCone ? "seek" : "none";
        tm.targetName = this.host.nameOf(this.target);
        tm.targetDist = d;
        // gun lead: where the nose must point for rounds to meet the target
        if (d < GUN.range * 1.5) {
          const tof = d / GUN.muzzleSpeed;
          this.velOf(this.target, _w);
          _v.copy(p.pos).addScaledVector(_w, tof).addScaledVector(own.vel, -tof).sub(own.pos).normalize().multiplyScalar(1000).add(own.pos);
          this.project(_v, cam, vw, vh, tm.pipper);
        }
      }
    }
    tm.lock = lock;
    tm.lockProgress = this.target === null ? 0 : this.lockT / this.lockNeed(this.target);
    _v.copy(own.pos).addScaledVector(_f, 1000);
    this.project(_v, cam, vw, vh, tm.bore);
    // gun cue: the boresight sits on the lead pipper while the target is in range (a forgiving window)
    tm.gunSolution = tm.pipper.visible && tm.bore.visible && tm.targetDist > 0 && tm.targetDist < GUN.range
      && Math.hypot(tm.pipper.x - tm.bore.x, tm.pipper.y - tm.bore.y) < Math.max(26, (GUN.hitRadius / tm.targetDist) * (vh / 1.2) + 14);
    const tone = weapons && tm.alive ? lock : "none";
    if (tone !== this.toneState) { this.toneState = tone; this.host.audio.setLockTone(tone); }

    // guns: report bursts at a steady rate while the trigger is held
    if (weapons && tm.alive && fire && tm.ammo > 0) {
      this.gunAcc += dt;
      const period = 1 / GUN.burstHz;
      while (this.gunAcc >= period && tm.ammo > 0) {
        this.gunAcc -= period;
        net.gun();
        tm.ammo = Math.max(0, tm.ammo - Math.round(GUN.rate / GUN.burstHz));
        this.fx.gun(own.pos, _f, own.vel, 2);
        this.host.audio.gun();
      }
    } else this.gunAcc = 1 / GUN.burstHz; // the next press fires at once

    // incoming missiles: warning level and bearing
    let warn = 0, bearing = 0;
    for (const [id, l] of this.launches) {
      if (l.target !== mine) continue;
      const e = net.entities.get(id);
      if (!e || !e.buffer.sample(net.serverNow() - INTERP_DELAY_MS, _pose)) continue;
      _v.set(_pose.x - own.pos.x, _pose.y - own.pos.y, _pose.z - own.pos.z);
      const d = _v.length();
      const level = Math.max(0, Math.min(1, 1 - d / 9000));
      if (level > warn) {
        warn = level;
        _q.copy(own.quat).invert();
        _v.applyQuaternion(_q);
        bearing = (Math.atan2(_v.x, -_v.z) * 180) / Math.PI;
      }
    }
    tm.warning = warn;
    tm.warnBearing = bearing;
    this.host.audio.setMissileWarning(tm.alive ? warn : 0);

    this.updateMarkers(cam, vw, vh, own.pos, hostiles, this.friends(this.friendIds));
    this.trackShots(cam, vw, vh);
  }

  /** Seconds of radar lock needed on a target: stealth aircraft take longer. */
  private lockNeed(id: number): number {
    if (id >= ENT_ID_BASE) return MISSILE.lockTime;
    const a = this.host.net.room?.players.find((p) => p.slot === id)?.aircraft;
    return MISSILE.lockTime * (a ? AIRCRAFT[a].lockTime : 1);
  }

  /** Our missiles in flight, for the HUD: where they are and how long until they reach the target. */
  private trackShots(cam: THREE.PerspectiveCamera, vw: number, vh: number): void {
    const net = this.host.net, mine = net.jetSlot, t = net.serverNow() - INTERP_DELAY_MS;
    const out = this.tm.shots;
    out.length = 0;
    for (const [id, l] of this.launches) {
      if (l.by !== mine || out.length >= this.shotPool.length) continue;
      const e = net.entities.get(id);
      if (!e || !e.buffer.sample(t, _pose)) continue;
      const s = this.shotPool[out.length];
      s.id = id;
      _v.set(_pose.x, _pose.y, _pose.z);
      this.project(_v, cam, vw, vh, s);
      const tp = this.poseOf(l.target);
      s.target = this.host.nameOf(l.target);
      s.dist = tp ? tp.pos.distanceTo(_v) : 0;
      s.tti = tp ? s.dist / Math.max(200, _pose.speed) : 0;
      out.push(s);
    }
  }

  private project(p: THREE.Vector3, cam: THREE.PerspectiveCamera, vw: number, vh: number, out: { x: number; y: number; visible: boolean }): void {
    _w.copy(p).project(cam);
    out.visible = _w.z < 1 && Math.abs(_w.x) < 1 && Math.abs(_w.y) < 1;
    out.x = (_w.x * 0.5 + 0.5) * vw;
    out.y = (-_w.y * 0.5 + 0.5) * vh;
  }

  private updateBandits(dt: number, cam: THREE.PerspectiveCamera, night: number): void {
    const net = this.host.net;
    const t = net.serverNow() - INTERP_DELAY_MS;
    const seen = new Set<number>();
    for (const e of net.entities.values()) {
      if (e.kind !== ENT_BANDIT) continue;
      seen.add(e.id);
      let b = this.bandits.get(e.id);
      const sampled = e.buffer.sample(t, _pose);
      if (!b) {
        if (!sampled) continue;
        // Black Talon flies light fighters in dark paint; its leader a stealth jet
        const leader = (_pose.flags & FLAG_LEADER) !== 0;
        const jet = new JetModel({ aircraft: leader ? "stealth" : "light", skin: leader ? TALON_LEADER_SKIN : TALON_SKIN, accent: HOSTILE_FORCE.livery, flag: false });
        this.group.add(jet.group);
        b = { id: e.id, jet, pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), has: false, crashed: false, live: false, hp: 100, leader };
        this.bandits.set(e.id, b);
      }
      b.hp = e.hp;
      if (!sampled) continue;
      _v.set(_pose.x, _pose.y, _pose.z);
      _q.set(_pose.qx, _pose.qy, _pose.qz, _pose.qw);
      if (!b.has || b.pos.distanceToSquared(_v) > 400 * 400) { b.pos.copy(_v); b.quat.copy(_q); b.has = true; }
      else { const k = 1 - Math.exp(-dt * 30); b.pos.lerp(_v, k); b.quat.slerp(_q, k); }
      if (e.buffer.velocity(t, _vel)) b.vel.set(_vel.x, _vel.y, _vel.z);
      b.leader = (_pose.flags & FLAG_LEADER) !== 0;
      const crashed = (_pose.flags & FLAG_CRASHED) !== 0;
      if (crashed && !b.crashed) this.fx.explode(b.pos);
      b.crashed = crashed;
      b.live = !crashed;
      const near = b.pos.distanceToSquared(cam.position) < 6000 * 6000;
      b.jet.group.visible = b.live && near;
      if (b.live && (_pose.flags & FLAG_SMOKE)) {
        _w.set(0, 0.4, 7).applyQuaternion(b.quat).add(b.pos);
        _up.set(0, 1, 0).applyQuaternion(b.quat);
        this.fx.damageSmoke(b.id, _w, _up, b.hp < 25 ? 1 : 0.6, dt);
      }
      if (!b.jet.group.visible) continue;
      b.jet.group.position.copy(b.pos);
      b.jet.group.quaternion.copy(b.quat);
      b.jet.update(NO_SURFACES, 0, 0.8, false, this.time, night);
    }
    for (const [id, b] of this.bandits) {
      if (seen.has(id)) continue;
      this.group.remove(b.jet.group);
      b.jet.dispose();
      this.bandits.delete(id);
    }
  }

  private updateMissiles(dt: number, camPos: THREE.Vector3): void {
    const net = this.host.net;
    const t = net.serverNow() - INTERP_DELAY_MS;
    for (const e of net.entities.values()) {
      if (e.kind !== ENT_MISSILE || !e.buffer.sample(t, _pose)) continue;
      this.fx.missile(e.id, _v.set(_pose.x, _pose.y, _pose.z), _q.set(_pose.qx, _pose.qy, _pose.qz, _pose.qw), _pose.throttle > 0.5, dt, camPos);
    }
  }

  private updateMarkers(cam: THREE.PerspectiveCamera, vw: number, vh: number, ownPos: THREE.Vector3, hostiles: number[], friends: number[]): void {
    let n = 0;
    const put = (id: number, kind: CombatMarker["kind"], pos: THREE.Vector3, hp: number) => {
      if (n >= MAX_MARKERS) return;
      const m = this.markers[n++];
      m.id = id;
      m.kind = kind;
      m.name = this.host.nameOf(id);
      m.dist = pos.distanceTo(ownPos);
      m.hp = hp;
      m.target = id === this.target;
      m.locked = m.target && this.tm.lock === "locked";
      _w.copy(pos).project(cam);
      const behind = _w.z > 1;
      let x = behind ? -_w.x : _w.x, y = behind ? -_w.y : _w.y;
      m.visible = !behind && Math.abs(x) < 0.98 && Math.abs(y) < 0.98;
      if (!m.visible) {
        // pin to the screen edge along the direction to the target
        const s = 0.92 / Math.max(Math.abs(x), Math.abs(y), 1e-3);
        x *= s; y *= s;
      }
      m.x = (x * 0.5 + 0.5) * vw;
      m.y = (-y * 0.5 + 0.5) * vh;
    };
    for (const id of hostiles) {
      const p = this.poseOf(id);
      if (!p) continue;
      const hp = id >= ENT_ID_BASE ? (this.bandits.get(id)?.hp ?? 0) / 100 : (this.host.net.players.get(id)?.hp ?? 0) / JET_HP;
      put(id, id >= ENT_ID_BASE ? "bandit" : "enemy", p.pos, Math.min(1, hp));
    }
    // friends last, so enemies always get a marker first; only fairly close friends, to keep the HUD clean
    for (const id of friends) {
      const p = this.poseOf(id);
      if (!p || p.pos.distanceTo(ownPos) > FRIEND_MARKER_RANGE) continue;
      put(id, "friend", p.pos, Math.min(1, (this.host.net.players.get(id)?.hp ?? 0) / JET_HP));
    }
    for (let i = n; i < MAX_MARKERS; i++) this.markers[i].id = -1;
  }

  dispose(): void {
    this.stop();
    this.fx.dispose();
  }
}
