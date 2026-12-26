import * as THREE from "three";
import type { ViewMode } from "../types";
import type { HeightField } from "../terrain/heightfield";
import { DEG, clamp, damp, easeInOut, valueNoise } from "../core/math";

export interface CameraTarget {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  vel: THREE.Vector3;
  speed: number;
  afterburner: boolean;
  gForce: number;
  agl: number;
  /** Body rates (rad/s: x pitch, y yaw, z roll) for looking into turns. */
  rates?: THREE.Vector3;
}

/** Replay cameras. auto, chase and cockpit reuse the flight views; the rest exist only in replays and photo mode. */
export const REPLAY_CAMS = ["auto", "chase", "cockpit", "formation", "flyby", "tracking", "free"] as const;
export type ReplayCam = (typeof REPLAY_CAMS)[number];

const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _up = new THREE.Vector3();
const _fwd = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

/** Third-person, cockpit and cinematic cameras with eased transitions between them. */
export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  mode: ViewMode = "chase-near";
  /** Free-look drag angles. */
  readonly look = { yaw: 0, pitch: 0.12 };
  private rigQuat = new THREE.Quaternion();
  private fromOffset = new THREE.Vector3();
  private fromQuat = new THREE.Quaternion();
  private fromFov = 60;
  private transT = 1;
  private targetPos = new THREE.Vector3();
  private targetQuat = new THREE.Quaternion();
  private targetFov = 60;
  private impulse = 0;
  private time = 0;
  private cine = { timer: 0, flyby: false, spot: new THREE.Vector3(), angle: 0, spotTimer: 0 };
  private initialized = false;
  /** Hangar view: a slow close orbit around the jet. */
  private showcase = false;
  private showAngle = 0.6;
  private showDist = 26;
  private showHeight = 5;
  /** Seconds before the hangar orbit resumes turning by itself after the player drags it. */
  private showHold = 0;
  /** Hangar: turn slowly around the jet on its own. */
  showAuto = true;
  /** Main-menu backdrop: a slow orbit from just below the jet, framed off-centre, away from the menu. */
  attract = false;
  /** Reduced-motion setting: far less shake and gentler zoom with speed. */
  reducedMotion = false;
  /** Smoothed look-ahead into turns (chase views), metres at the aim point. */
  private lead = new THREE.Vector2();
  /** Replay or photo camera; null for the flight views. Leaves `mode` alone, so clearing it returns to that. */
  replayCam: ReplayCam | null = null;
  /** Free camera: orbit around the jet, world-aligned (yaw, pitch in radians, distance in metres). */
  private orbitState = { yaw: 0, pitch: 0.15, dist: 24 };
  /** Tracking camera: a fixed spot near the ground that the jet flies past. */
  private track = { spot: new THREE.Vector3(), set: false };
  /** The next frame takes its field of view at once (after a cut). */
  private snapFov = false;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(62, aspect, 1, 140000);
  }

  get hideJet(): boolean {
    return this.viewMode === "cockpit" && this.transT > 0.6;
  }

  /** The flight view in use: a replay camera that borrows one, or the flight view itself. */
  private get viewMode(): ViewMode {
    const rc = this.replayCam;
    return rc === "auto" ? "cinematic" : rc === "chase" ? "chase-near" : rc === "cockpit" ? "cockpit" : this.mode;
  }

  private blendFrom(jetPos: THREE.Vector3, instant: boolean): void {
    this.fromOffset.copy(this.camera.position).sub(jetPos);
    this.fromQuat.copy(this.camera.quaternion);
    this.fromFov = this.camera.fov;
    this.transT = instant || !this.initialized ? 1 : 0;
    this.cine.timer = 0;
    this.cine.spotTimer = 0;
  }

  setMode(mode: ViewMode, jetPos: THREE.Vector3, instant = false): void {
    if (mode === this.mode && !instant && !this.replayCam) return;
    this.blendFrom(jetPos, instant);
    this.mode = mode;
    this.showcase = false;
    this.attract = false;
    this.replayCam = null;
  }

  /** Switches to a replay camera (null: back to the flight view), blending from the current view. */
  setReplayCam(cam: ReplayCam | null, jetPos: THREE.Vector3): void {
    if (cam === this.replayCam) return;
    this.blendFrom(jetPos, false);
    this.replayCam = cam;
    this.showcase = false;
    this.attract = false;
    this.track.set = false;
    if (cam === "free") {
      // start the orbit where the camera is, so nothing jumps
      _v.copy(this.camera.position).sub(jetPos);
      const d = _v.length();
      if (d > 1) {
        // start where the camera is, but never so far that the jet is a speck
        this.orbitState.dist = clamp(d, 8, 60);
        this.orbitState.yaw = Math.atan2(_v.x, _v.z);
        this.orbitState.pitch = clamp(Math.asin(clamp(_v.y / d, -1, 1)), -1.2, 1.4);
      }
    }
  }

  /** Free camera: drag to orbit (pixels). */
  orbit(dx: number, dy: number): void {
    this.orbitState.yaw -= dx * 0.006;
    this.orbitState.pitch = clamp(this.orbitState.pitch + dy * 0.005, -1.2, 1.4);
  }

  /** Free camera: zoom by a factor (<1 closer). */
  orbitZoom(f: number): void {
    this.orbitState.dist = clamp(this.orbitState.dist * f, 8, 400);
  }

  /** Turns the hangar orbit on or off (blending from the current view). */
  setShowcase(on: boolean, jetPos: THREE.Vector3): void {
    if (on === this.showcase) return;
    this.fromOffset.copy(this.camera.position).sub(jetPos);
    this.fromQuat.copy(this.camera.quaternion);
    this.fromFov = this.camera.fov;
    this.showcase = on;
    this.transT = this.initialized ? 0 : 1;
  }

  /** Ongoing buffeting 0..1 (flying through cloud). */
  turbulence = 0;

  shake(amount: number): void {
    this.impulse = Math.min(3, this.impulse + amount);
  }

  /** Hangar: drag to orbit (pixels), pauses the automatic turn for a moment. */
  showcaseOrbit(dx: number, dy: number): void {
    this.showAngle -= dx * 0.008;
    this.showHeight = clamp(this.showHeight + dy * 0.05, -6, 18);
    this.showHold = 3;
  }

  /** Hangar: zoom by a factor (<1 closer). */
  showcaseZoom(f: number): void {
    this.showDist = clamp(this.showDist * f, 13, 70);
  }

  /** Hangar: back to the default framing. */
  showcaseReset(): void {
    this.showDist = 26;
    this.showHeight = 5;
    this.showHold = 0;
  }

  dragLook(dx: number, dy: number): void {
    this.look.yaw -= dx * 0.005;
    this.look.pitch = clamp(this.look.pitch + dy * 0.004, -1.2, 1.3);
  }

  update(dt: number, t: CameraTarget, hf: HeightField | null): void {
    this.time += dt;
    if (!this.initialized) {
      this.rigQuat.copy(t.quat);
      this.initialized = true;
    }
    // orientation lag for chase views (no positional lag, so speed never stretches the camera away)
    this.rigQuat.slerp(t.quat, damp(5.5, dt));
    _fwd.set(0, 0, -1).applyQuaternion(t.quat);
    const speedK = clamp((t.speed - 120) / 380, 0, 1);
    let fov = 60;

    if (this.showcase) {
      // three-quarter views from all round, slightly above, framed to fill the left of the screen
      this.showHold = Math.max(0, this.showHold - dt);
      if (this.showAuto && this.showHold <= 0) this.showAngle += dt * 0.32;
      const r = this.showDist;
      _fwd.setY(0).normalize();
      const ang = Math.atan2(_fwd.x, _fwd.z) + this.showAngle;
      this.targetPos.set(t.pos.x + Math.sin(ang) * r, t.pos.y + this.showHeight * (r / 26) + Math.sin(this.showAngle * 0.7) * 2.5, t.pos.z + Math.cos(ang) * r);
      _v2.copy(t.pos);
      this.lookAt(this.targetPos, _v2, WORLD_UP);
      fov = 42;
    } else if (this.replayCam === "free") {
      const o = this.orbitState, c = Math.cos(o.pitch);
      this.targetPos.set(t.pos.x + Math.sin(o.yaw) * c * o.dist, t.pos.y + Math.sin(o.pitch) * o.dist, t.pos.z + Math.cos(o.yaw) * c * o.dist);
      _v2.copy(t.pos);
      this.lookAt(this.targetPos, _v2, WORLD_UP);
      fov = 50;
    } else if (this.replayCam === "formation") {
      // a wingman's view: off the right wing and a little behind, looking across at the jet
      _v.set(30, 4, 16).applyQuaternion(this.rigQuat);
      this.targetPos.copy(t.pos).add(_v);
      _v2.set(0, 0, -3).applyQuaternion(this.rigQuat).add(t.pos);
      _up.set(0, 1, 0).applyQuaternion(this.rigQuat).lerp(WORLD_UP, 0.4).normalize();
      this.lookAt(this.targetPos, _v2, _up);
      fov = 52;
    } else if (this.replayCam === "flyby") {
      this.flyby(dt, t, hf);
      this.lookAt(this.targetPos, t.pos, WORLD_UP);
      fov = 38;
    } else if (this.replayCam === "tracking") {
      fov = this.tracking(t, hf);
    } else switch (this.viewMode) {
      case "chase-near":
      case "chase-far": {
        const far = this.viewMode === "chase-far";
        _v.set(0, far ? 7.5 : 3.4, (far ? 40 : 17) + speedK * (far ? 6 : 3)).applyQuaternion(this.rigQuat);
        this.targetPos.copy(t.pos).add(_v);
        // aim a little into the turn (yaw and pitch rate), eased so it never twitches
        const r = t.rates, lk = damp(2.5, dt);
        this.lead.x += ((r ? clamp(r.y * 16, -5, 5) : 0) - this.lead.x) * lk;
        this.lead.y += ((r ? clamp(r.x * 10, -3, 4) : 0) - this.lead.y) * lk;
        _v2.set(this.lead.x, this.lead.y, -30).applyQuaternion(this.rigQuat).add(t.pos);
        _up.set(0, 1, 0).applyQuaternion(this.rigQuat).lerp(WORLD_UP, 0.55).normalize();
        this.lookAt(this.targetPos, _v2, _up);
        fov = 60 + (speedK * 13 + (t.afterburner ? 4 : 0)) * (this.reducedMotion ? 0.3 : 1);
        break;
      }
      case "cockpit": {
        _v.set(0, 0.95, -3.75).applyQuaternion(t.quat);
        this.targetPos.copy(t.pos).add(_v);
        this.targetQuat.copy(t.quat);
        fov = 72 + speedK * 8;
        break;
      }
      case "wingtip": {
        _v.set(-8.5, 1.3, 2.5).applyQuaternion(t.quat);
        this.targetPos.copy(t.pos).add(_v);
        _v2.set(1.5, 0, -14).applyQuaternion(t.quat).add(t.pos);
        _up.set(0, 1, 0).applyQuaternion(t.quat);
        this.lookAt(this.targetPos, _v2, _up);
        fov = 58 + speedK * 8;
        break;
      }
      case "topdown": {
        this.targetPos.set(t.pos.x, t.pos.y + 240, t.pos.z);
        _v2.copy(t.pos);
        _up.set(_fwd.x, 0, _fwd.z);
        if (_up.lengthSq() < 1e-4) _up.set(0, 0, -1);
        _up.normalize();
        this.lookAt(this.targetPos, _v2, _up);
        fov = 55;
        break;
      }
      case "cinematic": {
        this.updateCinematic(dt, t, hf);
        fov = this.attract ? 46 : this.cine.flyby ? 38 : 50;
        break;
      }
      case "freelook": {
        _e.set(this.look.pitch, this.look.yaw, 0, "YXZ");
        _q.setFromEuler(_e);
        _v.set(0, 0, 24).applyQuaternion(_q).applyQuaternion(this.rigQuat);
        this.targetPos.copy(t.pos).add(_v);
        _up.set(0, 1, 0).applyQuaternion(this.rigQuat).lerp(WORLD_UP, 0.7).normalize();
        this.lookAt(this.targetPos, t.pos, _up);
        fov = 60;
        break;
      }
    }
    this.targetFov = fov;

    // keep the camera above the ground
    if (hf) {
      const g = hf.heightAt(this.targetPos.x, this.targetPos.z) + 2.5;
      if (this.targetPos.y < g) this.targetPos.y = g;
    }

    // blend from the previous view (offset relative to the jet so speed doesn't matter)
    if (this.transT < 1) {
      this.transT = Math.min(1, this.transT + dt / 0.9);
      const k = easeInOut(this.transT);
      _v.copy(this.fromOffset).add(t.pos).lerp(this.targetPos, k);
      this.camera.position.copy(_v);
      this.camera.quaternion.copy(this.fromQuat).slerp(this.targetQuat, k);
      this.camera.fov = this.fromFov + (this.targetFov - this.fromFov) * k;
    } else {
      this.camera.position.copy(this.targetPos);
      this.camera.quaternion.copy(this.targetQuat);
      this.camera.fov += (this.targetFov - this.camera.fov) * (this.snapFov ? 1 : damp(3, dt));
      this.snapFov = false;
    }

    // shake: speed buffeting, afterburner rumble, low-level turbulence, G and impulses
    this.impulse = Math.max(0, this.impulse - dt * 1.8);
    const amp = speedK * 0.0025 + (t.afterburner ? 0.003 : 0) + (t.agl < 150 ? (1 - t.agl / 150) * speedK * 0.004 : 0)
      + Math.max(0, t.gForce - 5) * 0.0008 + this.impulse * 0.02 + this.turbulence * (0.002 + speedK * 0.003);
    const shakeAmp = this.reducedMotion ? Math.min(amp, this.impulse * 0.006) : amp;
    if (shakeAmp > 0 && this.mode !== "topdown") {
      const s = this.time * 18;
      _e.set(valueNoise(s, 1.3) * shakeAmp, valueNoise(s, 7.9) * shakeAmp, valueNoise(s, 4.1) * shakeAmp * 0.6, "YXZ");
      _q.setFromEuler(_e);
      this.camera.quaternion.multiply(_q);
    }
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  private lookAt(eye: THREE.Vector3, target: THREE.Vector3, up: THREE.Vector3): void {
    _m.lookAt(eye, target, up);
    this.targetQuat.setFromRotationMatrix(_m);
  }

  private updateCinematic(dt: number, t: CameraTarget, hf: HeightField | null): void {
    const c = this.cine;
    if (this.attract) {
      // seen from a little below, the jet sits against sky and the distant skyline instead of a nearby slope;
      // the aim point is shifted left so the jet lands in the right third, clear of the menu
      c.angle += dt * 0.11;
      const r = 38;
      this.targetPos.set(t.pos.x + Math.cos(c.angle) * r, t.pos.y - 5.5 + Math.sin(c.angle * 0.6) * 1.5, t.pos.z + Math.sin(c.angle) * r);
      _v.copy(t.pos).sub(this.targetPos).normalize();
      _v2.crossVectors(_v, WORLD_UP).normalize();
      const tanH = Math.tan((46 * DEG) / 2) * this.camera.aspect;
      const shift = Math.min(0.42, tanH * 0.48) * r;
      _v.copy(t.pos).addScaledVector(_v2, -shift);
      this.lookAt(this.targetPos, _v, WORLD_UP);
      return;
    }
    c.timer += dt;
    if (c.timer > 14) { c.timer = 0; c.flyby = !c.flyby; c.spotTimer = 0; }
    if (c.flyby) {
      this.flyby(dt, t, hf);
    } else {
      c.angle += dt * 0.22;
      this.targetPos.set(t.pos.x + Math.cos(c.angle) * 30, t.pos.y - 2 + Math.sin(c.angle * 0.7) * 4, t.pos.z + Math.sin(c.angle) * 30);
    }
    this.lookAt(this.targetPos, t.pos, WORLD_UP);
  }

  /** Parks the camera ahead of the jet, off to one side, and lets it fly past (sets targetPos). */
  private flyby(dt: number, t: CameraTarget, hf: HeightField | null): void {
    const c = this.cine;
    c.spotTimer -= dt;
    if (c.spotTimer <= 0) {
      const lead = Math.max(120, t.speed * 3);
      _v.copy(t.vel).setY(0);
      if (_v.lengthSq() < 1) _v.set(0, 0, -1).applyQuaternion(t.quat).setY(0);
      if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1);
      _v.normalize();
      _v2.set(-_v.z, 0, _v.x);
      c.spot.copy(t.pos).addScaledVector(_v, lead).addScaledVector(_v2, (Math.random() > 0.5 ? 1 : -1) * 45);
      c.spot.y = t.pos.y + 10;
      if (hf) c.spot.y = Math.max(c.spot.y, hf.heightAt(c.spot.x, c.spot.z) + 8);
      c.spotTimer = Math.max(4, (lead * 2) / Math.max(t.speed, 30));
    }
    this.targetPos.copy(c.spot);
  }

  /**
   * A camera on a fixed spot near the ground, like a photographer by the runway: it turns and zooms
   * to keep the jet framed, and moves ahead again once the jet is far past. Returns the field of view.
   */
  private tracking(t: CameraTarget, hf: HeightField | null): number {
    const tr = this.track;
    let d = tr.set ? tr.spot.distanceTo(t.pos) : Infinity;
    if (tr.set) {
      _v.copy(t.pos).sub(tr.spot);
      // gone past and well away: move on
      if (d > 2600 || (d > 900 && _v.dot(t.vel) > 0)) tr.set = false;
    }
    if (!tr.set) {
      const lead = clamp(t.speed * 5, 250, 1400);
      _v.copy(t.vel).setY(0);
      if (_v.lengthSq() < 1) _v.set(0, 0, -1).applyQuaternion(t.quat).setY(0);
      if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1);
      _v.normalize();
      _v2.set(-_v.z, 0, _v.x);
      tr.spot.copy(t.pos).addScaledVector(_v, lead).addScaledVector(_v2, (Math.random() > 0.5 ? 1 : -1) * (80 + Math.random() * 140));
      const ground = hf ? hf.heightAt(tr.spot.x, tr.spot.z) : t.pos.y - 100;
      // a little below the jet, so it is seen against the hills rather than empty sky (never in the ground)
      tr.spot.y = Math.max(ground + 8, t.pos.y - 20 - Math.random() * 30);
      tr.set = true;
      this.transT = 1; // a cut, not a pan
      this.snapFov = true;
      d = tr.spot.distanceTo(t.pos);
    }
    this.targetPos.copy(tr.spot);
    this.lookAt(this.targetPos, t.pos, WORLD_UP);
    // zoom so the jet stays roughly the same size on screen
    return clamp((2 * Math.atan(22 / Math.max(d, 1))) / DEG, 5, 55);
  }
}
