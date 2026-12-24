import * as THREE from "three";
import type { Environment } from "../effects/environment";
import { Explosion } from "../effects/particles";
import { Trail } from "../effects/trails";
import { GUN } from "./weapons";

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1), _d = new THREE.Vector3();

interface Tracer { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number }
interface Flash { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; size: number; drag: number; grav: number; r: number; g: number; b: number }

/**
 * Combat visuals: gun tracers, sparks and flares (instanced), missile bodies with smoke trails,
 * damage smoke and a small pool of explosions. Everything is pooled: no allocation per shot.
 */
export class CombatFx {
  readonly group = new THREE.Group();
  private tracers: Tracer[] = [];
  private tracerMesh: THREE.InstancedMesh;
  private flashes: Flash[] = [];
  private flashMesh: THREE.InstancedMesh;
  private flashColor: THREE.InstancedBufferAttribute;
  private explosions: Explosion[] = [];
  private nextExplosion = 0;
  private missiles = new Map<number, { body: THREE.Group; trail: Trail; flame: THREE.Mesh; seen: number; last: THREE.Vector3; up: THREE.Vector3 }>();
  private spareTrails: Trail[] = [];
  private smoke = new Map<number, { trail: Trail; seen: number }>();
  private missileGeo: THREE.BufferGeometry;
  private missileMat: THREE.MeshStandardMaterial;
  private flameGeo: THREE.BufferGeometry;
  private flameMat: THREE.MeshBasicMaterial;
  private disposables: Array<{ dispose(): void }> = [];
  private time = 0;
  private camPos = new THREE.Vector3();

  constructor(env: Environment, puff: THREE.Texture) {
    const tracerGeo = new THREE.BoxGeometry(0.22, 0.22, 1);
    const tracerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 2.6, 0.9), toneMapped: false, transparent: true, opacity: 0.95, depthWrite: false });
    this.tracerMesh = new THREE.InstancedMesh(tracerGeo, tracerMat, 320);
    this.tracerMesh.count = 0;
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 9;
    const flashGeo = new THREE.IcosahedronGeometry(1, 1);
    const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.flashMesh = new THREE.InstancedMesh(flashGeo, flashMat, 240);
    this.flashColor = new THREE.InstancedBufferAttribute(new Float32Array(240 * 3), 3);
    this.flashMesh.instanceColor = this.flashColor;
    this.flashMesh.count = 0;
    this.flashMesh.frustumCulled = false;
    this.flashMesh.renderOrder = 9;
    this.missileGeo = new THREE.CylinderGeometry(0.11, 0.11, 3, 8).rotateX(Math.PI / 2);
    this.missileMat = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, metalness: 0.3, roughness: 0.5 });
    this.flameGeo = new THREE.ConeGeometry(0.22, 2.4, 8).rotateX(-Math.PI / 2).translate(0, 0, 2.6);
    this.flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3, 1.2), toneMapped: false, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending });
    for (let i = 0; i < 6; i++) {
      const e = new Explosion(env, puff, 150);
      this.explosions.push(e);
      this.group.add(e.mesh);
    }
    this.group.add(this.tracerMesh, this.flashMesh);
    this.disposables.push(tracerGeo, tracerMat, flashGeo, flashMat, this.missileGeo, this.missileMat, this.flameGeo, this.flameMat, ...this.explosions);
  }

  /** A burst of rounds from the nose (local or remote shooter). */
  gun(origin: THREE.Vector3, fwd: THREE.Vector3, shooterVel: THREE.Vector3, rounds = 2): void {
    for (let i = 0; i < rounds; i++) {
      if (this.tracers.length >= 320) this.tracers.shift();
      const sp = GUN.spread * 1.4;
      _d.set(fwd.x + (Math.random() - 0.5) * sp * 2, fwd.y + (Math.random() - 0.5) * sp * 2, fwd.z + (Math.random() - 0.5) * sp * 2).normalize();
      // the second round is a few metres down the barrel already, so a burst reads as a stream
      const lead = i * 26;
      this.tracers.push({
        x: origin.x + _d.x * (8 + lead), y: origin.y + _d.y * (8 + lead) - 0.6, z: origin.z + _d.z * (8 + lead),
        vx: _d.x * GUN.muzzleSpeed + shooterVel.x, vy: _d.y * GUN.muzzleSpeed + shooterVel.y, vz: _d.z * GUN.muzzleSpeed + shooterVel.z,
        life: GUN.range / GUN.muzzleSpeed,
      });
    }
    // muzzle flash
    this.flash(origin.x + fwd.x * 8, origin.y + fwd.y * 8 - 0.6, origin.z + fwd.z * 8, 0, 0, 0, 0.06, 1.6, 0, 0, 6, 4, 1.5);
  }

  /** Bullet strikes: a spray of sparks. */
  sparks(at: THREE.Vector3, n = 6): void {
    for (let i = 0; i < n; i++) {
      this.flash(at.x, at.y, at.z, (Math.random() - 0.5) * 60, (Math.random() - 0.3) * 50, (Math.random() - 0.5) * 60, 0.25 + Math.random() * 0.25, 0.5 + Math.random() * 0.6, 2, 9.8, 5, 3, 1);
    }
  }

  /** A salvo of decoy flares behind a jet. */
  flares(at: THREE.Vector3, vel: THREE.Vector3, fwd: THREE.Vector3): void {
    for (let i = 0; i < 6; i++) {
      const side = (i % 2 ? 1 : -1) * (20 + Math.random() * 30);
      this.flash(at.x - fwd.x * 6, at.y - 1, at.z - fwd.z * 6,
        vel.x * 0.6 + fwd.z * side, vel.y * 0.6 - 15 - Math.random() * 10, vel.z * 0.6 - fwd.x * side,
        2.4, 2.2, 0.9, 9.8, 7, 6, 4.5);
    }
  }

  private flash(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, drag: number, grav: number, r: number, g: number, b: number): void {
    if (this.flashes.length >= 240) this.flashes.shift();
    this.flashes.push({ x, y, z, vx, vy, vz, life, max: life, size, drag, grav, r, g, b });
  }

  /** Launch: a flash and a puff of sparks at the rail. */
  launchFlash(at: THREE.Vector3, fwd: THREE.Vector3): void {
    const x = at.x + fwd.x * 8, y = at.y + fwd.y * 8 - 1.5, z = at.z + fwd.z * 8;
    this.flash(x, y, z, 0, 0, 0, 0.18, 7, 0, 0, 8, 5, 2);
    for (let i = 0; i < 8; i++) this.flash(x, y, z, (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40, (Math.random() - 0.5) * 40, 0.35, 1.4, 2, 0, 6, 4, 1.5);
  }

  /** A missile that missed and self-destructed: a small burst instead of a full explosion. */
  fizzle(at: THREE.Vector3): void {
    this.flash(at.x, at.y, at.z, 0, 0, 0, 0.3, 9, 0, 0, 6, 3.5, 1.2);
    this.sparks(at, 10);
  }

  explode(at: THREE.Vector3): void {
    this.explosions[this.nextExplosion].trigger(at);
    this.nextExplosion = (this.nextExplosion + 1) % this.explosions.length;
  }

  /** Missile body + exhaust + smoke trail, driven by the interpolated server position. */
  missile(id: number, pos: THREE.Vector3, quat: THREE.Quaternion, burning: boolean, dt: number, cam: THREE.Vector3): void {
    let m = this.missiles.get(id);
    if (!m) {
      const body = new THREE.Group();
      body.add(new THREE.Mesh(this.missileGeo, this.missileMat));
      const flame = new THREE.Mesh(this.flameGeo, this.flameMat);
      body.add(flame);
      const trail = this.spareTrails.pop() ?? new Trail(300, 1.5, 9, 0xf1f2f4, 0.03, 5, true);
      trail.clear();
      this.group.add(body, trail.mesh);
      m = { body, trail, flame, seen: 0, last: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0) };
      this.missiles.set(id, m);
    }
    m.seen = this.time;
    m.body.position.copy(pos);
    m.body.quaternion.copy(quat);
    // far away a 3 m missile is sub-pixel: grow it with distance so it stays readable
    const d = pos.distanceTo(cam);
    m.body.scale.setScalar(Math.max(1, d / 380));
    m.flame.visible = burning;
    m.flame.scale.set(1, 1, 0.8 + Math.random() * 0.5);
    m.last.set(0, 0, 2).applyQuaternion(quat).add(pos);
    m.up.set(0, 1, 0).applyQuaternion(quat);
    m.trail.update(dt, m.last, m.up, burning ? 1 : 0.4, cam);
    // rocket motor glow: a bright point that reads from kilometres away
    if (burning) this.flash(m.last.x, m.last.y, m.last.z, 0, 0, 0, 0.035, 2.6, 0, 0, 9, 5.5, 2.2);
  }

  /** Dark smoke behind a damaged jet (id: owner slot or bandit id). */
  damageSmoke(id: number, at: THREE.Vector3, up: THREE.Vector3, amount: number, dt: number): void {
    let s = this.smoke.get(id);
    if (!s) {
      if (amount <= 0) return;
      s = { trail: new Trail(140, 2.2, 5, 0x2a2826, 0.05, 3, true), seen: 0 };
      this.group.add(s.trail.mesh);
      this.smoke.set(id, s);
    }
    s.seen = this.time;
    s.trail.update(dt, at, up, amount, this.camPos);
  }

  update(dt: number, cam: THREE.Camera): void {
    this.time += dt;
    this.camPos.copy((cam as THREE.PerspectiveCamera).position);
    for (const e of this.explosions) e.update(dt);
    // retire missiles the server stopped sending; their trails linger, then go back to the pool
    for (const [id, m] of this.missiles) {
      if (this.time - m.seen > 0.25) {
        this.group.remove(m.body);
        this.missiles.delete(id);
        const t = m.trail, at = m.last, up = m.up;
        const fade = () => { this.group.remove(t.mesh); t.clear(); this.spareTrails.push(t); };
        // the smoke stays where it was laid and fades over a few seconds
        let left = 6;
        const tick = (d: number) => { left -= d; t.update(d, at, up, 0); return left > 0; };
        this.dying.push({ tick, done: fade });
      }
    }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      if (!this.dying[i].tick(dt)) { this.dying[i].done(); this.dying.splice(i, 1); }
    }
    for (const [id, s] of this.smoke) {
      if (this.time - s.seen > 8) { this.group.remove(s.trail.mesh); s.trail.dispose(); this.smoke.delete(id); }
    }
    // tracers: straight lines (gravity drop is tiny over their life)
    let n = 0;
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) { this.tracers.splice(i, 1); continue; }
      t.x += t.vx * dt; t.y += t.vy * dt - 4.9 * dt * dt; t.z += t.vz * dt; t.vy -= 9.8 * dt;
      _d.set(t.vx, t.vy, t.vz).normalize();
      _q.setFromUnitVectors(_z, _d);
      _s.set(1, 1, 22);
      _p.set(t.x, t.y, t.z);
      _m.compose(_p, _q, _s);
      this.tracerMesh.setMatrixAt(n++, _m);
    }
    this.tracerMesh.count = n;
    this.tracerMesh.instanceMatrix.needsUpdate = true;
    // flashes: sparks, flares, muzzle flashes
    n = 0;
    const camPos = (cam as THREE.PerspectiveCamera).position;
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life -= dt;
      if (f.life <= 0) { this.flashes.splice(i, 1); continue; }
      const k = Math.exp(-f.drag * dt);
      f.vx *= k; f.vy = f.vy * k - f.grav * dt; f.vz *= k;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      const a = f.life / f.max;
      // keep far-away flares visible: grow with distance a little
      const d = Math.hypot(f.x - camPos.x, f.y - camPos.y, f.z - camPos.z);
      const size = f.size * (0.4 + 0.6 * a) * Math.max(1, d / 900);
      _p.set(f.x, f.y, f.z);
      _q.identity();
      _s.setScalar(size);
      _m.compose(_p, _q, _s);
      this.flashMesh.setMatrixAt(n, _m);
      this.flashColor.setXYZ(n, f.r * a, f.g * a, f.b * a);
      n++;
    }
    this.flashMesh.count = n;
    this.flashMesh.instanceMatrix.needsUpdate = true;
    this.flashColor.needsUpdate = true;
  }

  private dying: Array<{ tick: (dt: number) => boolean; done: () => void }> = [];

  clear(): void {
    this.tracers.length = 0;
    this.flashes.length = 0;
    for (const m of this.missiles.values()) { this.group.remove(m.body, m.trail.mesh); m.trail.clear(); this.spareTrails.push(m.trail); }
    this.missiles.clear();
    for (const d of this.dying) d.done();
    this.dying.length = 0;
    for (const s of this.smoke.values()) { this.group.remove(s.trail.mesh); s.trail.dispose(); }
    this.smoke.clear();
  }

  dispose(): void {
    this.clear();
    for (const t of this.spareTrails) t.dispose();
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}
