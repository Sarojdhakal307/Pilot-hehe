import * as THREE from "three";
import type { Surface } from "../terrain/surface";
import {
  JET, type JetSpec, G, airDensity, speedOfSound, liftCoefficient, dragCoefficient, engineThrust, controlAuthority, dynamicPressure, stallSpeed,
} from "./aero";
import { clamp, damp, smoothstep, RAD } from "../core/math";
import type { AssistLevel } from "../types";

export interface FlightControls {
  pitch: number; // -1..1, + = nose up
  roll: number; // -1..1, + = roll right
  yaw: number; // -1..1, + = nose right
  throttle: number; // 0..1
  afterburner: boolean;
}

/** Brake parachute (real runways only): drag area in m², and the speed (m/s) it is dropped at. */
const CHUTE_AREA = 14, CHUTE_DROP = 14;

export type ContactResult = "none" | "touchdown" | "crash" | "bump";


const _fwd = new THREE.Vector3(), _up = new THREE.Vector3(), _right = new THREE.Vector3();
const _liftDir = new THREE.Vector3(), _vhat = new THREE.Vector3(), _force = new THREE.Vector3();
const _dq = new THREE.Quaternion(), _axis = new THREE.Vector3(), _n = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, "YXZ"), _tmp = new THREE.Vector3();

/**
 * Arcade-realistic jet: real lift/drag/thrust forces with a forgiving fly-by-wire rate controller
 * (alpha and G limited) so it never feels twitchy, plus stall behaviour and wheeled ground roll.
 */
export class Aircraft {
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  /** Body rates: x = pitch, y = yaw, z = roll (rad/s, + = up/right/right). */
  readonly rates = new THREE.Vector3();
  readonly prevPos = new THREE.Vector3();
  readonly prevQuat = new THREE.Quaternion();

  /** Performance of the aircraft type being flown. */
  spec: JetSpec = JET;
  /** Flight-computer help (see AssistLevel). */
  assist: AssistLevel = "assisted";
  throttle = 0;
  afterburner = false;
  gearDown = true;
  gearT = 1;
  autoGear = true;
  onGround = false;
  everAirborne = false;
  /** Brake parachute out. */
  chute = false;
  alpha = 0;
  beta = 0;
  gForce = 1;
  mach = 0;
  stalling = false;
  agl = 0;
  ground = 0;
  private time = 0;
  /** Smoothed control deflections for animating surfaces (-1..1). */
  readonly surfaces = { aileron: 0, elevator: 0, rudder: 0 };

  reset(x: number, y: number, z: number, heading: number, speed: number, onGround: boolean): void {
    this.pos.set(x, y, z);
    _euler.set(0, -heading, 0, "YXZ");
    this.quat.setFromEuler(_euler);
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.vel.copy(_fwd).multiplyScalar(speed);
    this.rates.set(0, 0, 0);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.onGround = onGround;
    this.everAirborne = !onGround;
    this.chute = false;
    this.gearDown = onGround || !!this.spec.fixedGear;
    this.gearT = this.gearDown ? 1 : 0;
    this.throttle = onGround ? 0 : 0.75;
    this.afterburner = false;
    this.gForce = 1;
    this.stalling = false;
  }

  get speed(): number {
    return this.vel.length();
  }

  /** One fixed physics step. Returns what happened at ground contact. */
  step(dt: number, c: FlightControls, hf: Surface, invulnerable: boolean): ContactResult {
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.time += dt;
    this.throttle = clamp(c.throttle, 0, 1);
    this.afterburner = c.afterburner && this.throttle > 0.9 && this.spec.thrustAB > this.spec.thrustDry;

    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    const speed = this.vel.length();
    const vx = this.vel.dot(_right), vy = this.vel.dot(_up), vz = this.vel.dot(_fwd);
    this.alpha = speed > 2 ? Math.atan2(-vy, Math.max(vz, 1)) : 0;
    this.beta = speed > 2 ? Math.atan2(vx, Math.max(vz, 1)) : 0;
    const rho = airDensity(this.pos.y);
    const q = dynamicPressure(rho, speed);
    const auth = controlAuthority(q, this.spec.authoritySpeed);
    this.mach = speed / speedOfSound(this.pos.y);

    // stall: high alpha or too slow while airborne
    const vs = stallSpeed(this.pos.y, this.spec);
    const stallAlpha = smoothstep(this.spec.alphaStall - 0.02, this.spec.alphaStall + 0.12, Math.abs(this.alpha));
    const stallSlow = this.onGround ? 0 : smoothstep(vs * 0.98, vs * 0.75, speed);
    const stallness = Math.max(stallAlpha, stallSlow);
    this.stalling = stallness > 0.35;

    // --- fly-by-wire rate commands ---
    const arcade = this.assist === "arcade", sim = this.assist === "sim";
    let cmdPitch = c.pitch * this.spec.pitchRate * auth;
    if (arcade && !this.onGround && speed > 40) {
      // turn compensation: in a bank, add the pitch rate a level turn needs (q = g tan(phi) sin(phi) / V)
      // while the pilot isn't pitching hard, so the nose doesn't sink in turns
      const phi = Math.atan2(-_right.y, _up.y);
      if (Math.abs(phi) < 1.25 && Math.abs(c.pitch) < 0.35) {
        cmdPitch += clamp((G * Math.tan(phi) * Math.sin(phi)) / speed, 0, this.spec.pitchRate * 0.5) * (1 - Math.abs(c.pitch) / 0.35);
      }
    }
    const alphaLim = this.spec.alphaStall * 0.85;
    if (cmdPitch > 0) cmdPitch *= Math.min(clamp((alphaLim - this.alpha) / 0.08, 0, 1), clamp((this.spec.maxG - this.gForce) / 1.5, 0, 1));
    else cmdPitch *= Math.min(clamp((alphaLim + this.alpha) / 0.08, 0, 1), clamp((this.gForce - this.spec.minG) / 1.2, 0, 1));
    let cmdRoll = c.roll * this.spec.rollRate * auth;
    let cmdYaw = c.yaw * this.spec.yawRate * auth;
    if (arcade && !this.onGround && Math.abs(c.roll) < 0.05) {
      // wing leveller: with the stick centred, roll back toward wings-level (not when inverted on purpose)
      const phi = Math.atan2(-_right.y, _up.y);
      if (Math.abs(phi) < 1.75) cmdRoll += clamp(-phi * 1.6, -this.spec.rollRate * 0.45, this.spec.rollRate * 0.45) * auth;
    }
    if (this.onGround) {
      cmdRoll = 0;
      cmdYaw = c.yaw * 0.45 * Math.min(1, speed / 15); // nose-wheel steering
      if (speed < (this.spec.rotateSpeed ?? 65)) cmdPitch = 0; // jets can't rotate before ~235 km/h
    }
    // stall protection (arcade): push the nose down before the wing quits instead of after
    if (arcade && !this.onGround && stallness > 0.05) {
      // too much alpha: ease it back to a safe value; too slow: lower the nose to gain speed, but only
      // down to a shallow dive (pushing harder would stall the wing the other way)
      const safe = this.spec.alphaStall * 0.3;
      const alphaCap = this.alpha > safe ? -(this.alpha - safe) * 6 : Infinity;
      const diveCap = Math.asin(clamp(_fwd.y, -1, 1)) > -0.45 ? -stallness * this.spec.pitchRate * 0.35 : Infinity;
      cmdPitch = Math.min(cmdPitch, alphaCap, diveCap);
    }
    // simulation: less filtering, so the jet carries its rotation (and overshoots) like real inertia
    const k = damp(sim ? 4.5 : 7.5, dt);
    this.rates.x += (cmdPitch - this.rates.x) * k;
    this.rates.z += (cmdRoll - this.rates.z) * damp(sim ? 5.5 : 9, dt);
    this.rates.y += (cmdYaw - this.rates.y) * k;
    // directional stability (kills sideslip) and stall nose-drop toward the flight path
    this.rates.y += this.beta * 4 * dt * Math.min(1, speed / 50);
    if (stallness > 0 && !this.onGround) {
      this.rates.x += -this.alpha * 8 * stallness * dt;
      // a stalled jet wants to drop its nose toward the ground
      this.rates.x += -0.6 * stallness * Math.max(0, _up.y) * dt;
      const rock = arcade ? 0.3 : sim ? 2.2 : 1.2;
      this.rates.z += Math.sin(this.time * 1.3) * rock * stallness * dt; // wing rock
      // simulation: a deep stall drops a wing
      if (sim && stallness > 0.6) this.rates.z += 1.4 * (stallness - 0.6) * Math.sign(Math.sin(this.time * 0.37) || 1) * dt;
    }
    this.surfaces.aileron += (c.roll - this.surfaces.aileron) * damp(10, dt);
    this.surfaces.elevator += (c.pitch - this.surfaces.elevator) * damp(10, dt);
    this.surfaces.rudder += (c.yaw - this.surfaces.rudder) * damp(10, dt);

    // integrate attitude: body rotation vector (pitch about +X, yaw about -Y, roll about -Z)
    _axis.set(this.rates.x, -this.rates.y, -this.rates.z);
    const ang = _axis.length() * dt;
    if (ang > 1e-9) {
      _dq.setFromAxisAngle(_axis.normalize(), ang);
      this.quat.multiply(_dq).normalize();
    }

    // --- forces ---
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    const gearDrag = this.gearT;
    const cl = liftCoefficient(this.alpha, this.spec);
    const cd = dragCoefficient(cl, this.mach, gearDrag, this.spec);
    const T = engineThrust(this.throttle, this.afterburner, rho, this.spec, speed);
    _force.copy(_fwd).multiplyScalar(T);
    if (speed > 1) {
      _vhat.copy(this.vel).divideScalar(speed);
      _liftDir.copy(_up).addScaledVector(_vhat, -_up.dot(_vhat)).normalize();
      _force.addScaledVector(_liftDir, q * this.spec.wingArea * cl);
      _force.addScaledVector(_vhat, -q * this.spec.wingArea * cd);
      // side force opposing sideslip
      _force.addScaledVector(_right, -q * this.spec.wingArea * 1.1 * this.beta);
    }
    // load factor felt by the pilot (non-gravitational acceleration along body up)
    this.gForce += (_force.dot(_up) / this.spec.mass / G - this.gForce) * damp(12, dt);

    this.vel.addScaledVector(_force, dt / this.spec.mass);
    this.vel.y -= G * dt;
    this.pos.addScaledVector(this.vel, dt);

    // gear animation & auto gear
    if (this.spec.fixedGear) this.gearDown = true;
    else if (this.autoGear && !this.onGround && this.everAirborne) {
      if (this.gearDown && this.agl > 60 && this.vel.y > 0 && speed > 95) this.gearDown = false;
    }
    this.gearT = clamp(this.gearT + (this.gearDown ? dt : -dt) * 0.55, 0, 1);

    return this.contact(dt, c, hf, invulnerable, speed);
  }

  private contact(dt: number, c: FlightControls, hf: Surface, invulnerable: boolean, speedBefore: number): ContactResult {
    const ground = hf.heightAt(this.pos.x, this.pos.z);
    this.ground = ground;
    const wheels = this.gearT > 0.98;
    const clearance = wheels ? this.spec.gearHeight : this.spec.bellyHeight;
    this.agl = this.pos.y - clearance - ground;
    // nose and tail probes catch steep slopes the centre point would miss
    _tmp.set(0, 0, -7.5).applyQuaternion(this.quat).add(this.pos);
    const noseHit = _tmp.y < hf.heightAt(_tmp.x, _tmp.z) + 0.3;
    _tmp.set(0, 0.5, 7.5).applyQuaternion(this.quat).add(this.pos);
    const tailHit = !this.onGround && _tmp.y < hf.heightAt(_tmp.x, _tmp.z) + 0.2;

    // a slow plane rises gently: a jet's margin would hold it on the runway
    if (this.agl > (this.spec.fixedGear ? 0.002 : 0.05) && !noseHit && !tailHit) {
      if (this.onGround && this.agl > 0.6) {
        this.onGround = false;
        this.chute = false;
        this.everAirborne = true;
      }
      return "none";
    }

    _euler.setFromQuaternion(this.quat, "YXZ");
    const pitch = _euler.x * RAD, roll = _euler.z * RAD;
    hf.normalAt(this.pos.x, this.pos.z, _n, 8);
    // on a sloping runway, sink rate and nose attitude count against the surface (tilt: nose-up slope ahead)
    let tilt = 0, sink = -this.vel.y;
    if (hf.sloped) {
      _fwd.set(0, 0, -1).applyQuaternion(this.quat).setY(0).normalize();
      tilt = Math.atan(-(_n.x * _fwd.x + _n.z * _fwd.z) / _n.y);
      sink = -this.vel.dot(_n);
    }
    const nose = pitch - tilt * RAD;
    const gentle = wheels && !noseHit && !tailHit && sink < 7 && Math.abs(roll) < 16 && nose > -4 && nose < 22 && _n.y > 0.985 && speedBefore < 125;

    // real hillsides stop a jet that runs off the end
    const ram = !!hf.sloped && this.onGround && _n.y < 0.94 && speedBefore > 12;

    if ((this.onGround && !ram) || gentle) {
      const wasAirborne = !this.onGround;
      this.onGround = true;
      this.pos.y = ground + clearance;
      // keep velocity on the ground plane
      const vn = this.vel.dot(_n);
      if (vn < 0) this.vel.addScaledVector(_n, -vn);
      const speed = this.vel.length();
      // tyre grip: velocity follows the nose
      _fwd.set(0, 0, -1).applyQuaternion(this.quat);
      _tmp.set(_fwd.x, 0, _fwd.z).normalize();
      const along = this.vel.x * _tmp.x + this.vel.z * _tmp.z;
      const grip = damp(6, dt);
      this.vel.x += (_tmp.x * along - this.vel.x) * grip;
      this.vel.z += (_tmp.z * along - this.vel.z) * grip;
      // rolling resistance; automatic braking at idle
      const mu = c.throttle < 0.05 ? 0.45 : 0.022;
      // throttle closed after a landing on a real runway: the brake parachute comes out by itself
      if (hf.sloped && !this.spec.fixedGear) this.chute = c.throttle < 0.05 && this.everAirborne && speed > (this.chute ? CHUTE_DROP : 35);
      const pull = this.chute ? dynamicPressure(airDensity(this.pos.y), speed) * CHUTE_AREA / this.spec.mass : 0;
      const decel = (mu * G + pull) * dt;
      if (speed > decel) this.vel.multiplyScalar(1 - decel / speed);
      else this.vel.set(0, 0, 0);
      // attitude: wings level, nose not below the ground
      const heading = _euler.y;
      let p = clamp(_euler.x, tilt, tilt + 0.3);
      if (hf.sloped && speed < (this.spec.rotateSpeed ?? 65)) p += (tilt - p) * damp(3, dt); // the nose wheel settles onto the slope
      _euler.set(p, heading, _euler.z * (1 - damp(8, dt)), "YXZ");
      this.quat.setFromEuler(_euler);
      if (this.rates.x < 0 && p <= tilt) this.rates.x = 0;
      return wasAirborne && this.everAirborne ? "touchdown" : "none";
    }

    if (invulnerable) {
      // Free Flight: bounce back into the air instead of crashing
      this.pos.y = ground + clearance + 12;
      this.vel.y = Math.abs(this.vel.y) * 0.3 + 12;
      this.vel.multiplyScalar(0.75);
      _euler.x = Math.max(_euler.x, 0.15);
      _euler.z *= 0.5;
      this.quat.setFromEuler(_euler);
      this.rates.set(0, 0, 0);
      return "bump";
    }
    return "crash";
  }

  /** Telemetry helpers. */
  headingDeg(): number {
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    return ((Math.atan2(_fwd.x, -_fwd.z) * RAD) % 360 + 360) % 360;
  }
  pitchDeg(): number {
    _fwd.set(0, 0, -1).applyQuaternion(this.quat);
    return Math.asin(clamp(_fwd.y, -1, 1)) * RAD;
  }
  rollDeg(): number {
    _right.set(1, 0, 0).applyQuaternion(this.quat);
    _up.set(0, 1, 0).applyQuaternion(this.quat);
    return Math.atan2(-_right.y, _up.y) * RAD;
  }
}
