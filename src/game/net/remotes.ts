import * as THREE from "three";
import { JetModel } from "../aircraft/jetModel";
import { paintKey } from "../aircraft/catalog";
import { INTERP_DELAY_MS, type Pose } from "./interp";
import { FLAG_AB, FLAG_CRASHED, FLAG_GEAR, type PlayerInfo } from "./protocol";
import type { NetClient } from "./client";
import type { RemoteTag } from "../types";

interface RemoteJet {
  slot: number;
  /** Colour, aircraft and paint the model was built with. */
  look: string;
  jet: JetModel;
  pose: Pose;
  gearT: number;
  crashed: boolean;
  /** Smoothed render position: absorbs small corrections instead of snapping. */
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  hasPose: boolean;
  /** Has a current pose and isn't crashed (the model itself may be culled by distance). */
  live: boolean;
}

/** Beyond this a 15 m jet is a couple of pixels: skip its ~40 draw calls, keep the name tag. */
const DRAW_DISTANCE = 5000;

const NO_SURFACES = { aileron: 0, elevator: 0, rudder: 0 };
const lookOf = (p: PlayerInfo) => `${p.color}|${p.aircraft}|${paintKey(p.skin, p.mod)}`;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion();

/**
 * Other players' jets. Each frame samples every snapshot buffer a little in the past (interpolation
 * delay), so motion stays smooth through jitter and dropped packets.
 */
export class RemotePlayers {
  readonly group = new THREE.Group();
  readonly tags: RemoteTag[] = [];
  private jets = new Map<number, RemoteJet>();
  private detail = 2;

  constructor(private onCrash: (at: THREE.Vector3) => void) {}

  /** Paint detail for the quality tier (see JetModel.setDetail). */
  setDetail(level: number): void {
    this.detail = level;
    for (const r of this.jets.values()) r.jet.setDetail(level);
  }

  /**
   * Sync the set of jets with the room's players (call when the room changes). Only jet owners have
   * jets (back-seaters ride in someone else's); `ownJet` is the jet we're in, drawn by the engine.
   */
  setPlayers(players: PlayerInfo[], ownJet: number): void {
    const names = new Map(players.map((p) => [p.slot, p.name]));
    const want = new Map(players.filter((p) => p.slot !== ownJet && p.crewOf === null).map((p) => [p.slot, p]));
    for (const [slot, r] of this.jets) {
      const p = want.get(slot);
      if (!p || lookOf(p) !== r.look) {
        this.group.remove(r.jet.group);
        r.jet.dispose();
        this.jets.delete(slot);
      }
    }
    for (const p of want.values()) {
      if (this.jets.has(p.slot)) continue;
      const jet = new JetModel({ aircraft: p.aircraft, skin: p.skin, mod: p.mod, accent: p.color });
      jet.setDetail(this.detail);
      jet.group.visible = false;
      this.group.add(jet.group);
      this.jets.set(p.slot, {
        slot: p.slot, look: lookOf(p), jet, gearT: 0, crashed: false, hasPose: false, live: false,
        pose: { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, throttle: 0, flags: 0 },
        pos: new THREE.Vector3(), quat: new THREE.Quaternion(),
      });
    }
    // name tags follow the player list order
    this.tags.length = 0;
    for (const p of want.values()) {
      const crew = p.seat2 !== null ? names.get(p.seat2) : undefined;
      this.tags.push({ slot: p.slot, name: crew ? `${p.name} & ${crew}` : p.name, color: p.color, x: 0, y: 0, visible: false, dist: 0, rank: 0 });
    }
  }

  clear(): void {
    for (const r of this.jets.values()) {
      this.group.remove(r.jet.group);
      r.jet.dispose();
    }
    this.jets.clear();
    this.tags.length = 0;
  }

  get count(): number {
    return this.jets.size;
  }

  update(net: NetClient, dt: number, time: number, night: number, cam: THREE.Camera, vw: number, vh: number): void {
    if (!this.jets.size) return;
    const t = net.serverNow() - INTERP_DELAY_MS;
    const now = performance.now();
    for (const r of this.jets.values()) {
      const st = net.players.get(r.slot);
      const stale = !st || now - st.lastSeen > 3000;
      if (!st || stale || !st.buffer.sample(t, r.pose)) {
        r.jet.group.visible = false;
        r.live = false;
        continue;
      }
      const p = r.pose;
      const crashed = (p.flags & FLAG_CRASHED) !== 0;
      if (crashed && !r.crashed) this.onCrash(_v.set(p.x, p.y, p.z));
      r.crashed = crashed;
      _v.set(p.x, p.y, p.z);
      _q.set(p.qx, p.qy, p.qz, p.qw);
      // big jumps (respawns, first sample) snap; small ones blend over a few frames
      if (!r.hasPose || r.pos.distanceToSquared(_v) > 400 * 400) {
        r.pos.copy(_v);
        r.quat.copy(_q);
        r.hasPose = true;
      } else {
        const k = 1 - Math.exp(-dt * 30);
        r.pos.lerp(_v, k);
        r.quat.slerp(_q, k);
      }
      r.gearT += (((p.flags & FLAG_GEAR) ? 1 : 0) - r.gearT) * Math.min(1, dt * 1.5);
      r.live = !crashed;
      const near = r.pos.distanceToSquared((cam as THREE.PerspectiveCamera).position) < DRAW_DISTANCE * DRAW_DISTANCE;
      r.jet.group.visible = r.live && near;
      if (!r.jet.group.visible) continue;
      r.jet.group.position.copy(r.pos);
      r.jet.group.quaternion.copy(r.quat);
      r.jet.update(NO_SURFACES, r.gearT, p.throttle, (p.flags & FLAG_AB) !== 0, time, night);
    }
    for (const tag of this.tags) {
      const r = this.jets.get(tag.slot);
      const st = net.players.get(tag.slot);
      tag.rank = st?.rank ?? 0;
      if (!r || !r.live) { tag.visible = false; continue; }
      _v.copy(r.pos);
      _v.y += 14;
      tag.dist = _v.distanceTo((cam as THREE.PerspectiveCamera).position);
      _v.project(cam);
      tag.visible = _v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05 && tag.dist < 40000;
      tag.x = (_v.x * 0.5 + 0.5) * vw;
      tag.y = (-_v.y * 0.5 + 0.5) * vh;
    }
  }

  /** World position of a player's jet (for spectating / follow cameras). */
  positionOf(slot: number): THREE.Vector3 | null {
    const r = this.jets.get(slot);
    return r?.hasPose ? r.pos : null;
  }

  /** Rendered pose of a live jet (targeting, effects, formation picking). */
  poseOf(slot: number): { pos: THREE.Vector3; quat: THREE.Quaternion } | null {
    const r = this.jets.get(slot);
    return r?.hasPose && r.live ? { pos: r.pos, quat: r.quat } : null;
  }

  dispose(): void {
    this.clear();
  }
}
