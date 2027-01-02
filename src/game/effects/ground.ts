import * as THREE from "three";
import type { Landscape } from "../terrain/surface";
import type { Environment } from "./environment";
import { TREE_STRIDE } from "../terrain/protocol";
import type { RunwayWorld } from "../world/world";
import { runwayLevel } from "../world/runway";
import { rng } from "../core/math";

function colorize(geo: THREE.BufferGeometry, color: THREE.Color): THREE.BufferGeometry {
  const n = geo.getAttribute("position").count;
  const c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[i * 3] = color.r; c[i * 3 + 1] = color.g; c[i * 3 + 2] = color.b; }
  geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return geo;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  const nonIndexed = parts.map((p) => { const g = p.index ? p.toNonIndexed() : p; total += g.getAttribute("position").count; return g; });
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const g of nonIndexed) {
    g.computeVertexNormals();
    pos.set(g.getAttribute("position").array as Float32Array, o * 3);
    nrm.set(g.getAttribute("normal").array as Float32Array, o * 3);
    col.set(g.getAttribute("color").array as Float32Array, o * 3);
    o += g.getAttribute("position").count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return out;
}

/** Two instanced tree species fed from the near terrain chunks. */
export class Trees {
  readonly group = new THREE.Group();
  private broad: THREE.InstancedMesh;
  private conifer: THREE.InstancedMesh;
  private version = -1;
  private mat = new THREE.MeshLambertMaterial({ vertexColors: true });

  /** dark: the real world's woods, which are darker than the classic world's. */
  constructor(private capacity: number, dark = false) {
    const trunk = () => colorize(new THREE.CylinderGeometry(0.5, 0.7, 4, 5).translate(0, 2, 0), new THREE.Color(0.25, 0.17, 0.1));
    const broadGeo = merge([trunk(), colorize(new THREE.IcosahedronGeometry(5.5, 0).scale(1, 0.9, 1).translate(0, 8, 0), dark ? new THREE.Color(0.07, 0.1, 0.042) : new THREE.Color(0.13, 0.27, 0.08))]);
    const conGeo = merge([trunk(), colorize(new THREE.ConeGeometry(4, 15, 6).translate(0, 10, 0), dark ? new THREE.Color(0.045, 0.075, 0.045) : new THREE.Color(0.08, 0.2, 0.09))]);
    this.broad = new THREE.InstancedMesh(broadGeo, this.mat, capacity);
    this.conifer = new THREE.InstancedMesh(conGeo, this.mat, capacity);
    for (const m of [this.broad, this.conifer]) {
      m.count = 0;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
  }

  setCapacity(n: number): void {
    this.capacity = Math.min(n, this.broad.instanceMatrix.count);
    this.version = -1;
  }

  /** Rebuilds instance buffers only when the set of near chunks changed. */
  sync(version: number, each: (fn: (t: Float32Array) => void) => void): void {
    if (version === this.version) return;
    this.version = version;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const color = new THREE.Color();
    let nb = 0, nc = 0;
    each((t) => {
      for (let i = 0; i < t.length; i += TREE_STRIDE) {
        const conifer = t[i + 4] > 0.5;
        if (conifer ? nc >= this.capacity : nb >= this.capacity) continue;
        const sc = t[i + 3];
        p.set(t[i], t[i + 1] - 0.5, t[i + 2]);
        q.setFromAxisAngle(up, (t[i] * 0.37 + t[i + 2] * 0.11) % 6.28);
        s.set(sc, sc * (0.85 + ((t[i] * 13.1) % 1) * 0.3), sc);
        m.compose(p, q, s);
        const tint = 0.8 + ((t[i + 2] * 7.3) % 1) * 0.4;
        color.setRGB(tint, tint * (0.95 + ((t[i] * 3.7) % 1) * 0.1), tint);
        if (conifer) { this.conifer.setMatrixAt(nc, m); this.conifer.setColorAt(nc, color); nc++; }
        else { this.broad.setMatrixAt(nb, m); this.broad.setColorAt(nb, color); nb++; }
      }
    });
    this.broad.count = nb;
    this.conifer.count = nc;
    for (const mesh of [this.broad, this.conifer]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.broad.geometry.dispose();
    this.conifer.geometry.dispose();
    this.mat.dispose();
    this.broad.dispose();
    this.conifer.dispose();
  }
}

const LIGHTS_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
uniform float uPx;
uniform float uNight;
varying vec3 vColor;
varying float vA;
void main() {
  vec4 mv = viewMatrix * modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  gl_PointSize = clamp(uPx * aSize * 22.0 / d, 1.2, 9.0);
  vColor = aColor;
  vA = uNight * (1.0 - smoothstep(30000.0, 60000.0, d));
}
`;
const LIGHTS_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, r) * vA;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vColor * (1.5 + 2.0 * smoothstep(0.25, 0.0, r)), a);
}
`;

/** Warm city and village lights for the Night theme. */
export class CityLights {
  readonly points: THREE.Points;
  private uniforms: Record<string, THREE.IUniform>;
  constructor(env: Environment, hf: Landscape, cities: Array<{ x: number; z: number; r: number; lights: number }>, villages: number) {
    const r = rng(1234);
    const pos: number[] = [], size: number[] = [], col: number[] = [];
    const push = (x: number, z: number, s: number, warm: boolean) => {
      pos.push(x, hf.heightAt(x, z) + 6, z);
      size.push(s);
      if (warm) col.push(1, 0.62 + r() * 0.2, 0.25 + r() * 0.15);
      else col.push(0.85, 0.9, 1);
    };
    for (const c of cities) {
      for (let i = 0; i < c.lights; i++) {
        // gaussian-ish spread, denser in the centre
        const a = r() * Math.PI * 2, d = Math.sqrt(-2 * Math.log(1 - r() * 0.99)) * c.r * 0.38;
        push(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, 0.6 + r() * 0.8, r() > 0.12);
      }
    }
    let placed = 0, tries = 0;
    while (placed < villages && tries < villages * 20) {
      tries++;
      const x = hf.minX + r() * (hf.maxX - hf.minX), z = hf.minZ + r() * (hf.maxZ - hf.minZ);
      const h = hf.baseHeight(x, z);
      if (h < 80 || h > 2800 || hf.waterAt(x, z) > 0.3) continue;
      const n = 1 + Math.floor(r() * 4);
      for (let k = 0; k < n; k++) push(x + (r() - 0.5) * 300, z + (r() - 0.5) * 300, 0.5 + r() * 0.4, true);
      placed++;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
    geo.setAttribute("aColor", new THREE.Float32BufferAttribute(col, 3));
    this.uniforms = { uPx: { value: 600 }, uNight: env.uniforms.uNight };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: LIGHTS_VERT, fragmentShader: LIGHTS_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }
  update(viewportHeight: number, night: number): void {
    this.uniforms.uPx.value = viewportHeight;
    this.points.visible = night > 0.04;
  }
  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

function runwayTexture(): THREE.CanvasTexture {
  // 256 px across a ~45 m runway: ~0.18 m per texel, so markings stay crisp up close
  const W = 256, H = 1024;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#5c5d60"; // weathered asphalt (~0.11 linear albedo)
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random() > 0.5 ? 255 : 0;
    g.fillStyle = `rgba(${v},${v},${v},0.05)`;
    g.fillRect(Math.random() * W, Math.random() * H, 2, 2);
  }
  // darker tyre-worn strip down the middle
  const wear = g.createLinearGradient(0, 0, W, 0);
  wear.addColorStop(0.3, "rgba(0,0,0,0)");
  wear.addColorStop(0.5, "rgba(20,20,22,0.25)");
  wear.addColorStop(0.7, "rgba(0,0,0,0)");
  g.fillStyle = wear;
  g.fillRect(0, 0, W, H);
  g.fillStyle = "#e6e6e2";
  for (let y = 0; y < H; y += 128) g.fillRect(W / 2 - 3, y + 16, 6, 72); // centre-line dashes (~1 m wide)
  g.fillRect(6, 0, 5, H); // edge lines
  g.fillRect(W - 11, 0, 5, H);
  const t = new THREE.CanvasTexture(c);
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft round sprite so point lights are not drawn as squares. */
function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.6)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Threshold stripes across a runway, with a gap on the centreline, lying flat. */
function pianoKeys(width: number): THREE.BufferGeometry {
  const pos: number[] = [], pitch = 3.6, n = Math.floor((width / 2 - 3) / pitch);
  for (const side of [-1, 1]) for (let k = 0; k < n; k++) {
    const x = side * (pitch * k + 2.7), a = x - 0.9, b = x + 0.9;
    pos.push(a, 0, -15, a, 0, 15, b, 0, -15, b, 0, -15, a, 0, 15, b, 0, 15);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Seven-segment strokes of the digits: top, upper left, upper right, middle, lower left, lower right, bottom. */
const DIGITS = ["1110111", "0010010", "1011101", "1011011", "0111010", "1101011", "1101111", "1010010", "1111111", "1111011"];

/** A real runway's number, and the touchdown and aiming blocks beyond it, lying flat and read from -z to +z's far side. */
function numberMarks(number: number, width: number, blocks: boolean): THREE.BufferGeometry {
  const pos: number[] = [], box = (x0: number, x1: number, z0: number, z1: number) => pos.push(x0, 0, z0, x0, 0, z1, x1, 0, z0, x1, 0, z0, x0, 0, z1, x1, 0, z1);
  const W = 5, H = 15, T = 1.3;
  String(number).padStart(2, "0").split("").forEach((d, i) => {
    const x = i ? 1.6 : -1.6 - W, s = DIGITS[+d];
    if (s[0] === "1") box(x, x + W, -H, -H + T * 1.5);
    if (s[3] === "1") box(x, x + W, -H / 2 - T * 0.75, -H / 2 + T * 0.75);
    if (s[6] === "1") box(x, x + W, -T * 1.5, 0);
    if (s[1] === "1") box(x, x + T, -H, -H / 2);
    if (s[2] === "1") box(x + W - T, x + W, -H, -H / 2);
    if (s[4] === "1") box(x, x + T, -H / 2, 0);
    if (s[5] === "1") box(x + W - T, x + W, -H / 2, 0);
  });
  if (blocks) for (const side of [-1, 1]) {
    const at = (x: number, w: number, z: number, l: number) => box(Math.min(side * x, side * (x + w)), Math.max(side * x, side * (x + w)), -z - l, -z);
    for (let k = 0; k < 3; k++) at(width * 0.2 + k * 3.2, 1.8, 105, 22);
    at(width * 0.2, 8, 345, 50); // aiming point
    for (let k = 0; k < 2; k++) at(width * 0.2 + k * 3.2, 1.8, 555, 22);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Runway strips with markings and edge lights. */
/** Beyond this, a runway is a speck (m). */
const SEEN = 60000;
export class Runways {
  readonly group = new THREE.Group();
  /** Metres the ground falls away per square metre of distance (0: a flat world). */
  curve = 0;
  private strips: Array<{ mesh: THREE.Mesh; y: number }> = [];
  private disposables: Array<{ dispose(): void }> = [];
  private lightMat: THREE.PointsMaterial;
  constructor(runways: RunwayWorld[]) {
    const tex = runwayTexture();
    const glow = glowTexture();
    this.lightMat = new THREE.PointsMaterial({ color: 0xffe9a0, map: glow, size: 3, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.disposables.push(tex, glow, this.lightMat);
    for (const r of runways) {
      const t = tex.clone();
      t.repeat.set(1, r.length / 260);
      t.needsUpdate = true;
      const mat = new THREE.MeshLambertMaterial({ map: t, color: r.profile ? 0xfff0dc : 0xffffff, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      // in the strip's own frame the runway heads toward -z; a sloping one follows its height profile
      const rise = (z: number) => runwayLevel(r, r.length / 2 - z) - r.level;
      const bend = (g: THREE.BufferGeometry, z0 = 0) => {
        if (!r.profile) return;
        const p = g.getAttribute("position");
        for (let i = 0; i < p.count; i++) p.setY(i, rise(z0 + p.getZ(i)));
        g.computeVertexNormals();
      };
      const geo = new THREE.PlaneGeometry(r.width, r.length, 1, r.profile ? Math.ceil(r.length / 34) : 1);
      geo.rotateX(-Math.PI / 2);
      bend(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(r.x, r.level + 0.15, r.z);
      mesh.rotation.y = -r.heading;
      this.group.add(mesh);
      this.strips.push({ mesh, y: mesh.position.y });
      // threshold piano keys
      const keysMat = new THREE.MeshLambertMaterial({ color: 0xeeeeee, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
      for (const end of [-1, 1]) {
        const z = end * (r.length / 2 - 25) - (end > 0 ? r.displaced ?? 0 : 0);
        const keysGeo = r.profile ? pianoKeys(r.width) : new THREE.PlaneGeometry(r.width * 0.8, 30).rotateX(-Math.PI / 2);
        bend(keysGeo, z);
        const k = new THREE.Mesh(keysGeo, keysMat);
        k.position.set(0, 0.02, z);
        mesh.add(k);
        this.disposables.push(keysGeo);
      }
      if (r.profile) {
        // the number each pilot sees on approach, just past that end's stripes
        const own = Number(/(\d\d)$/.exec(r.name ?? "")?.[1] ?? 0);
        if (own) for (const end of [1, -1]) {
          const z = end * (r.length / 2 - 62) - (end > 0 ? r.displaced ?? 0 : 0), g = numberMarks(end > 0 ? own : ((own + 17) % 36) + 1, r.width, r.length > 1800);
          if (end < 0) g.rotateY(Math.PI);
          bend(g, z);
          const m = new THREE.Mesh(g, keysMat);
          m.position.set(0, 0.02, z);
          mesh.add(m);
          this.disposables.push(g);
        }
      }
      // edge lights every 60 m
      const pts: number[] = [];
      for (let d = -r.length / 2; d <= r.length / 2; d += 60) for (const side of [-1, 1]) pts.push(side * (r.width / 2 + 2), 1 + (r.profile ? rise(d) : 0), d);
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
      const lights = new THREE.Points(lg, this.lightMat);
      mesh.add(lights);
      this.disposables.push(t, mat, geo, keysMat, lg);
    }
  }
  /** Keeps the strips on the ground as it curves away with distance. */
  update(cam: THREE.Vector3): void {
    if (this.curve) for (const s of this.strips) {
      const d2 = (cam.x - s.mesh.position.x) ** 2 + (cam.z - s.mesh.position.z) ** 2;
      s.mesh.visible = d2 < SEEN * SEEN;
      s.mesh.position.y = s.y - d2 * this.curve;
    }
  }
  setNight(night: number): void {
    this.lightMat.opacity = 0.25 + night * 0.75;
    this.lightMat.size = 2 + night * 3;
  }
  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}

/** The brake parachute behind a jet slowing down on a real runway. */
export class BrakeChute {
  readonly group = new THREE.Group();
  private open = 0;
  private canopy: THREE.BufferGeometry;
  private lines = new THREE.BufferGeometry();
  private cloth = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private cord = new THREE.LineBasicMaterial({ color: 0xd8d8d0 });
  constructor() {
    const R = 2.4, DIST = 19;
    // a dome open toward the jet, in alternating panels
    const dome = new THREE.SphereGeometry(R, 16, 5, 0, Math.PI * 2, 0, Math.PI * 0.42);
    dome.rotateX(Math.PI / 2);
    this.canopy = dome.toNonIndexed();
    dome.dispose();
    this.canopy.translate(0, 0, DIST - R * 0.25);
    const p = this.canopy.getAttribute("position"), c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i += 3) {
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const red = Math.floor(((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * 16) % 2 === 0;
      for (let k = 0; k < 3; k++) { c[(i + k) * 3] = red ? 0.75 : 0.9; c[(i + k) * 3 + 1] = red ? 0.06 : 0.9; c[(i + k) * 3 + 2] = red ? 0.1 : 0.86; }
    }
    this.canopy.setAttribute("color", new THREE.BufferAttribute(c, 3));
    const pts: number[] = [], r = R * Math.sin(Math.PI * 0.42);
    for (let k = 0; k < 8; k++) pts.push(0, 0, 0, Math.cos((k * Math.PI) / 4) * r, Math.sin((k * Math.PI) / 4) * r, DIST);
    this.lines.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.group.add(new THREE.Mesh(this.canopy, this.cloth), new THREE.LineSegments(this.lines, this.cord));
    this.group.visible = false;
  }
  /** tail: metres from the jet's centre to where the parachute is fixed. */
  update(out: boolean, pos: THREE.Vector3, quat: THREE.Quaternion, tail: number, dt: number): void {
    this.open = out ? Math.min(1, this.open + dt * 2.5) : 0;
    this.group.visible = this.open > 0;
    if (!this.group.visible) return;
    this.group.quaternion.copy(quat);
    this.group.position.set(0, 0.6, tail).applyQuaternion(quat).add(pos);
    const wide = 0.25 + 0.75 * this.open;
    this.group.scale.set(wide, wide, 0.4 + 0.6 * this.open);
  }
  dispose(): void {
    this.canopy.dispose();
    this.lines.dispose();
    this.cloth.dispose();
    this.cord.dispose();
  }
}

const BEAM_VERT = /* glsl */ `
varying float vH;
void main() { vH = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vH;
void main() { gl_FragColor = vec4(uColor * 1.6, (1.0 - vH) * uOpacity); }
`;

/** Light beams marking unvisited himals; scaled with distance so they stay readable. */
export class Beacons {
  readonly group = new THREE.Group();
  private beams: Array<{ mesh: THREE.Mesh; mat: THREE.ShaderMaterial; pos: THREE.Vector3 }> = [];
  private geo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true).translate(0, 0.5, 0);
  constructor(positions: THREE.Vector3[]) {
    for (const p of positions) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(1, 0.78, 0.2) }, uOpacity: { value: 0.5 } },
        vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.geo, mat);
      mesh.position.copy(p);
      mesh.renderOrder = 3;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.beams.push({ mesh, mat, pos: p.clone() });
    }
  }
  /** Metres the ground falls away per square metre of distance (0: a flat world). */
  curve = 0;
  update(cam: THREE.Vector3, visited: boolean[], show: boolean): void {
    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      const d = cam.distanceTo(b.pos);
      b.mesh.position.y = b.pos.y - d * d * this.curve;
      b.mesh.visible = show && d < 90000 && d > 1200;
      const w = Math.max(25, d * 0.004);
      b.mesh.scale.set(w, 3500 + d * 0.02, w);
      (b.mat.uniforms.uColor.value as THREE.Color).setRGB(visited[i] ? 0.3 : 1, visited[i] ? 1 : 0.78, visited[i] ? 0.45 : 0.2);
      b.mat.uniforms.uOpacity.value = visited[i] ? 0.18 : 0.5;
    }
  }
  dispose(): void {
    this.geo.dispose();
    for (const b of this.beams) b.mat.dispose();
    this.group.clear();
  }
}
