import * as THREE from "three";
import { quatFromDir } from "../combat/kinematics";

/** Wing positions in the leader's body frame (x right, y up, z aft), metres. */
export function wingOffset(pos: number, out = new THREE.Vector3()): THREE.Vector3 {
  const k = Math.max(1, Math.ceil(pos / 2));
  const side = pos % 2 === 1 ? 1 : -1;
  return out.set(side * 26 * k, -3.5 * k, 22 * k);
}

export interface LeaderState {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
}

/** What the autopilot writes back (a subset of Aircraft). */
export interface Body {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  prevPos: THREE.Vector3;
  prevQuat: THREE.Quaternion;
}

const _t = new THREE.Vector3(), _e = new THREE.Vector3(), _want = new THREE.Vector3(), _dv = new THREE.Vector3();
const _dir = new THREE.Vector3(), _q = new THREE.Quaternion(), _lat = new THREE.Vector3(), _r = new THREE.Vector3();

/**
 * Formation autopilot ("lock on to a wingman"): flies the jet to its wing position and holds it.
 * Joining is a pursuit curve with a closure speed that tapers off; once close it blends into the
 * leader's attitude. Motion is acceleration-limited (about 4 G) so it always looks flown, never
 * snapped. The leader's pose comes from the network and is smoothed here.
 */
export class FormationAutopilot {
  /** Distance to the wing position (m). */
  dist = Infinity;
  /** Within a few metres of the slot. */
  locked = false;
  /** Load factor the autopilot is pulling (for the HUD and effects). */
  g = 1;
  private lp = new THREE.Vector3();
  private lv = new THREE.Vector3();
  private lq = new THREE.Quaternion();
  private has = false;

  reset(): void {
    this.has = false;
    this.locked = false;
    this.dist = Infinity;
    this.g = 1;
  }

  /** Advances the jet by dt toward wing position `pos` on the leader. */
  step(dt: number, body: Body, leader: LeaderState, pos: number): void {
    // leader smoothing: predict with its velocity, then correct softly toward the network pose
    if (!this.has) {
      this.lp.copy(leader.pos);
      this.lv.copy(leader.vel);
      this.lq.copy(leader.quat);
      this.has = true;
    } else {
      this.lp.addScaledVector(this.lv, dt);
      const k = 1 - Math.exp(-dt * 6);
      this.lp.lerp(leader.pos, k);
      this.lv.lerp(leader.vel, k);
      this.lq.slerp(leader.quat, 1 - Math.exp(-dt * 5));
    }
    body.prevPos.copy(body.pos);
    body.prevQuat.copy(body.quat);

    wingOffset(pos, _t).applyQuaternion(this.lq).add(this.lp);
    _e.subVectors(_t, body.pos);
    const d = _e.length();
    this.dist = d;
    // closure: fast when far (up to 140 m/s), tapering to a gentle spring near the slot
    const close = d > 1 ? Math.min(140, Math.sqrt(2 * 14 * d), d * 1.3) : d * 1.3;
    _want.copy(this.lv);
    if (d > 1e-3) _want.addScaledVector(_e, close / d);
    // never slower than a safe flying speed along the leader's track
    if (_want.length() < 95) _want.setLength(95);
    _dv.subVectors(_want, body.vel);
    const aMax = 4 * 9.81;
    const dvLen = _dv.length();
    if (dvLen > aMax * dt) _dv.multiplyScalar((aMax * dt) / dvLen);
    // lateral acceleration (for bank and G)
    _dir.copy(body.vel).normalize();
    _lat.copy(_dv).addScaledVector(_dir, -_dv.dot(_dir)).divideScalar(Math.max(dt, 1e-4));
    body.vel.add(_dv);
    body.pos.addScaledVector(body.vel, dt);
    this.g += (1 + _lat.length() / 9.81 - this.g) * Math.min(1, dt * 4);

    // attitude: coordinated turn along the flight path far out, the leader's attitude in close
    _dir.copy(body.vel).normalize();
    _r.set(1, 0, 0).applyQuaternion(body.quat);
    const bank = Math.max(-1.3, Math.min(1.3, Math.atan2(_lat.dot(_r), 9.81)));
    const qa = quatFromDir({ x: _dir.x, y: _dir.y, z: _dir.z }, bank);
    _q.set(qa[0], qa[1], qa[2], qa[3]);
    const near = Math.min(1, Math.max(0, 1 - (d - 25) / 250));
    if (near > 0) _q.slerp(this.lq, near);
    body.quat.slerp(_q, 1 - Math.exp(-dt * 5));
    this.locked = d < 8;
  }
}
