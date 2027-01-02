import * as THREE from "three";
import type { Projection } from "../geo/projection";
import type { RunwayWorld } from "../world/world";
import type { MapContact, RemoteTag } from "../types";
import type { ParkedModels } from "../effects/airport";
import { TrafficSchedule, type TrafficKind, type TrafficPlane } from "./schedule";

/** Drawn nearer than this (m); farther out only the lights and contrails show. */
const DRAW: Record<TrafficKind, number> = { airliner: 16000, turboprop: 9000, helicopter: 6000 };
const LIGHT_RANGE = 25000, CONTRAIL_RANGE = 90000, CONTRAIL_FROM = 8500;
/** Name tags: the nearest few only. */
const TAGS = 3, TAG_RANGE = 12000;
const TAG_COLOR = 0x9fc3dd;
const KIND_NAME: Record<TrafficKind, string> = { airliner: "Airliner", turboprop: "Twin prop", helicopter: "Helicopter" };
/** Map ids, clear of players (0-7) and combat (100 and up). */
const MAP_ID = 900;

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, "YXZ"), _c = new THREE.Color();
const ONE = new THREE.Vector3(1, 1, 1);

/** Ground to stand parked and rolling aircraft on. */
interface GroundAt { heightAt(x: number, z: number): number }

interface Model {
  body: THREE.BufferGeometry;
  /** Turning propellers or rotors, seen as discs. */
  discs: THREE.BufferGeometry | null;
  /** Left wing tip, right wing tip, beacon (in the model's own axes). */
  lights: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
}

interface Parts { body: THREE.Mesh; discs: THREE.Mesh; contrail: THREE.Mesh }

/** Lights in the sky at once (three per aircraft). */
const MAX_LIGHTS = 72;
const LIGHT_VERT = /* glsl */ `
uniform vec4 uLights[${MAX_LIGHTS}]; // position, brightness
varying vec3 vColor;
void main() {
  vec4 l = uLights[int(position.x)];
  vColor = color * l.w;
  gl_Position = l.w > 0.0 ? projectionMatrix * viewMatrix * vec4(l.xyz, 1.0) : vec4(0.0, 0.0, 2.0, 1.0);
  gl_PointSize = 3.5;
}
`;
const LIGHT_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor * smoothstep(0.5, 0.3, length(gl_PointCoord - 0.5)), 1.0);
  #include <colorspace_fragment>
}
`;

/**
 * The air traffic you see: simulated, or live aircraft in its place. Never both. Each aircraft is a plain mesh sharing its type's geometry and one
 * material, and the lights take their places from uniforms. Nothing is uploaded to GPU buffers while
 * flying: doing that every frame (as instancing needs) stalled the driver and halved the frame rate.
 */
export class Fleet {
  readonly group = new THREE.Group();
  readonly tags: RemoteTag[] = [];
  readonly schedule: TrafficSchedule;
  /** Metres the ground falls away per square metre of distance. */
  curve = 0;
  private readonly models: Record<TrafficKind, Model>;
  private readonly parts: Parts[] = [];
  /** Live aircraft, shown instead of the simulated ones. */
  private live: TrafficPlane[] | null = null;
  private readonly paint = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.5 });
  private readonly disc = new THREE.MeshBasicMaterial({ color: 0x30343a, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false });
  private readonly vapour = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  private readonly trail = contrail();
  private readonly lamps = Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4());
  private readonly lights: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(proj: Projection, runways: RunwayWorld[]) {
    this.schedule = new TrafficSchedule(proj, runways);
    this.models = {
      airliner: { body: airliner(), discs: null, lights: [new THREE.Vector3(-17, 4.2, 3.6), new THREE.Vector3(17, 4.2, 3.6), new THREE.Vector3(0, 6.1, 0)] },
      turboprop: { body: turboprop(), discs: discs([[-2.9, 2.75, -2.75, 1.3], [2.9, 2.75, -2.75, 1.3]], false), lights: [new THREE.Vector3(-9.8, 3.15, -0.6), new THREE.Vector3(9.8, 3.15, -0.6), new THREE.Vector3(0, 5.4, 7.2)] },
      helicopter: { body: helicopter(), discs: discs([[0, 3.35, 0, 5.4]], true), lights: [new THREE.Vector3(-1.3, 1.4, 0), new THREE.Vector3(1.3, 1.4, 0), new THREE.Vector3(0, 3.2, 6.6)] },
    };
    this.grow();
    const geo = new THREE.BufferGeometry(), col = [1, 0.05, 0.05, 0.05, 1, 0.2, 2.2, 2.2, 2.2];
    geo.setAttribute("position", new THREE.Float32BufferAttribute(Array.from({ length: MAX_LIGHTS * 3 }, (_, i) => (i % 3 ? 0 : i / 3)), 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: MAX_LIGHTS * 3 }, (_, i) => col[i % 9]), 3));
    this.lights = new THREE.Points(geo, new THREE.ShaderMaterial({
      uniforms: { uLights: { value: this.lamps } }, vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG,
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.lights.frustumCulled = false;
    this.group.add(this.lights);
    this.group.name = "traffic";
    for (let i = 0; i < TAGS; i++) this.tags.push({ slot: -1 - i, name: "", color: TAG_COLOR, x: 0, y: 0, visible: false, dist: 0, rank: 0 });
  }

  private get planes(): TrafficPlane[] {
    return this.live ?? this.schedule.planes;
  }
  /** The shapes and paint of parked aircraft. */
  get parkedModels(): ParkedModels {
    return { airliner: this.models.airliner.body, turboprop: this.models.turboprop.body, paint: this.paint };
  }
  get isLive(): boolean {
    return this.live !== null;
  }
  /** Shows live aircraft, or null for the simulated ones. */
  setLive(planes: TrafficPlane[] | null): void {
    if (planes === this.live) return;
    this.live = planes;
    for (const m of this.parts) m.body.visible = m.discs.visible = m.contrail.visible = false;
    this.grow();
  }
  /** A set of meshes for every aircraft in the list. */
  private grow(): void {
    while (this.parts.length < this.planes.length) {
      const any = this.models.turboprop;
      this.parts.push({ body: this.mesh(any.body, this.paint), discs: this.mesh(any.discs!, this.disc), contrail: this.mesh(this.trail, this.vapour) });
    }
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.matrixAutoUpdate = false;
    m.visible = false;
    this.group.add(m);
    return m;
  }

  /** clock: ms, the same for everyone in a room. time: seconds, for the flashing lights. */
  update(clock: number, time: number, night: number, ground: GroundAt, cam: THREE.PerspectiveCamera, vw: number, vh: number): void {
    if (!this.live) this.schedule.update(clock);
    const eye = cam.position, glow = 0.35 + night * 0.9;
    let lit = 0;
    const show = (m: THREE.Mesh, on: boolean) => { m.visible = on; if (on) m.matrix.copy(_m); };
    for (const t of this.planes) {
      const d = t.gone ? Infinity : Math.hypot(t.x - eye.x, t.y - eye.y, t.z - eye.z), near = d < DRAW[t.kind], m = this.parts[t.id], model = this.models[t.kind];
      let pitch = t.pitch;
      if (t.ground && near) {
        // stand on the ground that is drawn, along its slope
        const fx = Math.sin(t.heading) * 5, fz = -Math.cos(t.heading) * 5;
        t.y = ground.heightAt(t.x, t.z);
        pitch = Math.atan2(ground.heightAt(t.x + fx, t.z + fz) - ground.heightAt(t.x - fx, t.z - fz), 10);
      } else if (this.live && near) t.y = Math.max(t.y, ground.heightAt(t.x, t.z) + 2); // reported heights are rough
      _q.setFromEuler(_e.set(pitch, -t.heading, -t.bank));
      _m.compose(_p.set(t.x, t.y - d * d * this.curve, t.z), _q, ONE);
      m.body.geometry = model.body;
      if (model.discs) m.discs.geometry = model.discs;
      show(m.body, near);
      show(m.discs, near && !!model.discs && (t.speed > 0 || !t.ground)); // engines stopped when parked
      if (d < LIGHT_RANGE && !(t.ground && t.speed === 0) && lit + 3 <= MAX_LIGHTS) {
        const flash = (time * 1.1 + t.id * 0.37) % 1 < 0.08 ? glow : 0;
        model.lights.forEach((l, i) => { _p.copy(l).applyMatrix4(_m); this.lamps[lit++].set(_p.x, _p.y, _p.z, i === 2 ? flash : glow); });
      }
      const trail = t.kind === "airliner" && d < CONTRAIL_RANGE && t.y > CONTRAIL_FROM;
      if (trail) _m.compose(_p.set(t.x, t.y - d * d * this.curve, t.z), _q.setFromEuler(_e.set(0, -t.heading, 0)), ONE);
      show(m.contrail, trail);
    }
    this.lights.visible = lit > 0;
    this.lights.geometry.setDrawRange(0, lit);
    this.vapour.color.copy(_c.setScalar(1 - night * 0.88));
    this.placeTags(cam, vw, vh);
  }

  /** Labels the nearest moving aircraft. Every label says whether it is live or simulated. */
  private placeTags(cam: THREE.PerspectiveCamera, vw: number, vh: number): void {
    const near: Array<{ t: TrafficPlane; d: number }> = [];
    for (const t of this.planes) {
      if (t.gone || t.speed === 0) continue;
      const d = Math.hypot(t.x - cam.position.x, t.y - cam.position.y, t.z - cam.position.z);
      if (d < TAG_RANGE) near.push({ t, d });
    }
    near.sort((a, b) => a.d - b.d);
    this.tags.forEach((tag, i) => {
      const n = near[i];
      tag.visible = false;
      if (!n) return;
      _p.set(n.t.x, n.t.y + 12 - n.d * n.d * this.curve, n.t.z).project(cam);
      tag.name = `${this.live ? "LIVE" : "SIM"} ${KIND_NAME[n.t.kind]} ${n.t.label}`;
      tag.dist = n.d;
      tag.visible = _p.z < 1 && Math.abs(_p.x) < 1.05 && Math.abs(_p.y) < 1.05;
      tag.x = (_p.x * 0.5 + 0.5) * vw;
      tag.y = (-_p.y * 0.5 + 0.5) * vh;
      // a label that would cover a nearer one stays hidden
      for (let j = 0; j < i; j++) if (this.tags[j].visible && Math.abs(this.tags[j].x - tag.x) < 270 && Math.abs(this.tags[j].y - tag.y) < 24) tag.visible = false;
    });
  }

  hideTags(): void {
    for (const t of this.tags) t.visible = false;
  }

  /** Adds the traffic to the minimap and the big map. */
  contacts(out: MapContact[]): void {
    for (const t of this.planes) {
      if (!t.gone) out.push({ id: MAP_ID + t.id, x: t.x, z: t.z, heading: t.heading, kind: "traffic", name: KIND_NAME[t.kind], color: TAG_COLOR });
    }
  }

  dispose(): void {
    for (const m of Object.values(this.models)) { m.body.dispose(); m.discs?.dispose(); }
    this.trail.dispose();
    this.lights.geometry.dispose();
    this.lights.material.dispose();
    this.paint.dispose();
    this.disc.dispose();
    this.vapour.dispose();
    this.group.clear();
  }
}

// ------------------------------------------------------------ models
// Low-poly, nose toward -z, wheels on y = 0. Invented liveries.

const WHITE = 0xf1f3f5, GREY = 0x9aa3ab, DARK = 0x23282e, TEAL = 0x0f6f7c, ORANGE = 0xd9772b, RED = 0xb9303a, GLASS = 0x1b2a38;

/** Joins parts into one geometry with a colour per part. */
function join(parts: Array<[THREE.BufferGeometry, number]>): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  for (const [part, colour] of parts) {
    const g = part.index ? part.toNonIndexed() : part, p = g.getAttribute("position"), n = g.getAttribute("normal");
    _c.set(colour);
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); col.push(_c.r, _c.g, _c.b); }
    if (g !== part) g.dispose();
    part.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  return out;
}

/** A tube along z through rings of [z, radius, centre height]. squash: height over width. */
function hull(rings: Array<[z: number, r: number, y: number]>, sides = 14, squash = 1): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [], w = sides + 1;
  for (const [z, r, y] of rings) for (let i = 0; i <= sides; i++) { const a = (i / sides) * Math.PI * 2; pos.push(Math.cos(a) * r, y + Math.sin(a) * r * squash, z); }
  for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < sides; i++) { const a = j * w + i; idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A flat tapered surface from a root to a tip: [x, y, leading edge z, chord, thickness]. Flat shaded. */
function fin(root: [number, number, number, number, number], tip: [number, number, number, number, number], upright = false): THREE.BufferGeometry {
  const corners: THREE.Vector3[] = [];
  for (const [x, y, z, chord, thick] of [root, tip]) for (const [dz, dt] of [[0, 0], [0.3, 1], [1, 0], [0.3, -1]]) {
    corners.push(new THREE.Vector3(x + (upright ? (dt * thick) / 2 : 0), y + (upright ? 0 : (dt * thick) / 2), z + dz * chord));
  }
  const pos: number[] = [], tri = (a: number, b: number, c: number) => { for (const k of [a, b, c]) pos.push(corners[k].x, corners[k].y, corners[k].z); };
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; tri(i, j, i + 4); tri(j, j + 4, i + 4); }
  tri(4, 5, 6); tri(4, 6, 7);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  // the same list of corners faces outward on one side only: make every face point away from the surface's middle
  const mid = corners.reduce((a, b) => a.add(b), new THREE.Vector3()).divideScalar(corners.length), n = g.getAttribute("normal"), p = g.getAttribute("position");
  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 - mid.x, cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3 - mid.y, cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3 - mid.z;
    if (cx * n.getX(i) + cy * n.getY(i) + cz * n.getZ(i) >= 0) continue;
    for (const a of [p, n]) { const [x, y, z] = [a.getX(i + 1), a.getY(i + 1), a.getZ(i + 1)]; a.setXYZ(i + 1, a.getX(i + 2), a.getY(i + 2), a.getZ(i + 2)); a.setXYZ(i + 2, x, y, z); }
    for (let k = i; k < i + 3; k++) n.setXYZ(k, -n.getX(k), -n.getY(k), -n.getZ(k));
  }
  return g;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
const wheel = (r: number, w: number, x: number, z: number) => new THREE.CylinderGeometry(r, r, w, 10).rotateZ(Math.PI / 2).translate(x, r, z);

/** A 38 m narrow-body jet. */
function airliner(): THREE.BufferGeometry {
  const y = 3.5, parts: Array<[THREE.BufferGeometry, number]> = [
    [hull([[-18.6, 0.05, y - 0.35], [-18, 0.8, y - 0.3], [-16.8, 1.45, y - 0.12], [-15, 1.9, y], [-13, 2, y], [8, 2, y], [13, 1.5, y + 0.45], [18, 0.5, y + 1.1], [18.9, 0.1, y + 1.2]], 18), WHITE],
    [box(2.5, 0.55, 0.9, 0, y + 0.95, -16.3), GLASS],
    [hull([[-12.5, 2.03, y - 0.02], [7.5, 2.03, y - 0.02]], 18, 0.1), TEAL],
    [fin([0, y + 1.6, 9.5, 6.2, 0.5], [0, y + 8, 15.2, 2.4, 0.2], true), TEAL],
  ];
  for (const s of [-1, 1]) {
    parts.push(
      [fin([s * 1.2, y - 1, -4.6, 7, 0.8], [s * 17, y + 0.7, 3.3, 1.7, 0.2]), GREY],
      [fin([s * 17, y + 0.7, 3.4, 1.6, 0.12], [s * 17.5, y + 2.5, 4.7, 0.7, 0.08], true), TEAL],
      [fin([s * 0.6, y + 1, 13.2, 3.6, 0.35], [s * 6.2, y + 1.5, 16.2, 1.5, 0.12]), WHITE],
      [hull([[-5.6, 0.95, 0], [-5.2, 1.12, 0], [-3.4, 1.1, 0], [-1.2, 0.7, 0], [-0.4, 0.3, 0]], 12).translate(s * 5.7, y - 1.75, 0), TEAL],
      [new THREE.CircleGeometry(0.95, 12).rotateY(Math.PI).translate(s * 5.7, y - 1.75, -5.55), DARK],
      [box(0.25, 1.5, 0.3, s * 3.6, 1.4, 1.2), GREY], [wheel(0.55, 0.9, s * 3.6, 1.2), DARK],
    );
  }
  parts.push([box(0.2, 1.6, 0.25, 0, 1.2, -13), GREY], [wheel(0.38, 0.5, 0, -13), DARK]);
  return join(parts);
}

/** A 16 m high-wing twin, the kind that flies to mountain strips. */
function turboprop(): THREE.BufferGeometry {
  const y = 1.75, parts: Array<[THREE.BufferGeometry, number]> = [
    [hull([[-7.4, 0.08, y - 0.2], [-6.9, 0.42, y - 0.15], [-5.2, 0.75, y], [-4.2, 0.92, y + 0.08], [2.2, 0.92, y + 0.08], [6, 0.45, y + 0.5], [8.2, 0.12, y + 0.8]], 12), WHITE],
    [box(1.35, 0.5, 0.9, 0, y + 0.62, -4.5), GLASS],
    [hull([[-4.1, 0.95, y - 0.1], [3, 0.88, y]], 12, 0.14), ORANGE],
    [fin([0, y + 0.8, 5.2, 2.6, 0.25], [0, y + 3.6, 6.6, 1.5, 0.14], true), ORANGE],
    [fin([0, y + 1.05, -2.1, 2, 0.34], [9.9, y + 1.35, -1.6, 1.5, 0.2]), WHITE], [fin([0, y + 1.05, -2.1, 2, 0.34], [-9.9, y + 1.35, -1.6, 1.5, 0.2]), WHITE],
    [wheel(0.35, 0.3, 0, -5.4), DARK], [box(0.12, 0.8, 0.12, 0, 0.8, -5.4), GREY],
  ];
  for (const s of [-1, 1]) {
    parts.push(
      [hull([[-2.75, 0.14, y + 1], [-2.5, 0.34, y + 1], [-0.6, 0.4, y + 1], [0.9, 0.12, y + 1.1]], 10).translate(s * 2.9, 0, 0), ORANGE],
      [fin([0, y + 1.9, 6, 1.6, 0.18], [s * 3.2, y + 1.9, 6.4, 1.2, 0.1]), WHITE],
      [fin([s * 0.6, y - 0.55, 0.1, 0.5, 0.2], [s * 1.85, 0.5, 0.2, 0.4, 0.16]), GREY], [wheel(0.45, 0.35, s * 1.9, 0.4), DARK],
    );
  }
  return join(parts);
}

/** An 11 m light helicopter. */
function helicopter(): THREE.BufferGeometry {
  const y = 1.55, parts: Array<[THREE.BufferGeometry, number]> = [
    [hull([[-2.5, 0.06, y - 0.25], [-2.1, 0.55, y - 0.15], [-1.1, 0.92, y], [0.4, 0.95, y + 0.05], [1.6, 0.6, y + 0.3], [2.4, 0.24, y + 0.55], [6.9, 0.12, y + 0.85]], 12, 1.05), RED],
    [hull([[-2.3, 0.42, y + 0.05], [-1.6, 0.8, y + 0.12], [-0.9, 0.95, y + 0.14]], 12, 0.95), GLASS],
    [hull([[-0.7, 0.2, y + 1.05], [-0.1, 0.45, y + 1.1], [1.5, 0.25, y + 0.95]], 10), WHITE],
    [box(0.16, 0.55, 0.16, 0, y + 1.6, 0), GREY],
    [fin([0, y + 0.5, 6.1, 0.9, 0.1], [0, y + 1.9, 6.8, 0.6, 0.06], true), WHITE],
    [fin([-0.9, y + 0.8, 5.2, 0.5, 0.06], [0.9, y + 0.8, 5.2, 0.5, 0.06]), WHITE],
  ];
  for (const s of [-1, 1]) parts.push([box(0.09, 0.09, 3.2, s * 1.05, 0.08, -0.2), GREY], [box(0.07, 0.75, 0.07, s * 0.95, 0.42, -0.9), GREY], [box(0.07, 0.75, 0.07, s * 0.95, 0.42, 0.6), GREY]);
  return join(parts);
}

/** Discs at [x, y, z, radius]; flat: level like a rotor, otherwise facing forward. */
function discs(at: Array<[number, number, number, number]>, flat: boolean): THREE.BufferGeometry {
  return join(at.map(([x, y, z, r]) => {
    const g = new THREE.CircleGeometry(r, 20);
    if (flat) g.rotateX(-Math.PI / 2);
    return [g.translate(x, y, z), 0xffffff];
  }));
}

/** Two crossed ribbons trailing 9 km behind, fading out at both ends. */
function contrail(): THREE.BufferGeometry {
  const rows: Array<[z: number, half: number, alpha: number]> = [[60, 3, 0], [260, 8, 0.55], [2500, 22, 0.4], [6000, 42, 0.18], [9000, 60, 0]];
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (const upright of [false, true]) {
    const base = pos.length / 3;
    for (const [z, half, alpha] of rows) for (const s of [-1, 0, 1]) { pos.push(upright ? 0 : s * half, 3 + (upright ? s * half : 0), z); col.push(1, 1, 1, s ? 0 : alpha); }
    for (let j = 0; j + 1 < rows.length; j++) for (let i = 0; i < 2; i++) { const a = base + j * 3 + i; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx);
  return g;
}
