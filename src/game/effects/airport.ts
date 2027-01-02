import * as THREE from "three";
import type { Environment } from "./environment";
import { FOG_GLSL, HASH_GLSL } from "./shaderlib";
import { pavedAt, type Airport, type AirportBuilding, type Line, type Pavement } from "../world/airport";
import { rng } from "../core/math";

/** Drawn nearer than this (m). */
const SEEN = 14000, PLANES_SEEN = 7000;

interface Ground {
  heightAt(x: number, z: number): number;
  /** True when the ground is loaded as finely as the map has it. */
  finestAt(x: number, z: number): boolean;
}

/** What a face is made of (aWall.z). */
const ROOF = 0, BRICK = 1, OFFICE = 2, METAL = 3, DOOR = 4, SHAFT = 5, CAB = 6, PLAIN = 7;

const VERT = /* glsl */ `
attribute vec4 aWall;    // metres along the wall, metres up, material, height of the wall
attribute float aGround; // height of the ground under the building
uniform float uCurve;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vWall;
varying vec3 vColor;
void main() {
  vec3 local = position + vec3(0.0, aGround, 0.0);
  vWorld = (modelMatrix * vec4(local, 1.0)).xyz;
  vNormal = normal;
  vWall = aWall;
  vColor = color;
  float far = distance(vWorld.xz, cameraPosition.xz);
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(local, 1.0) - viewMatrix * vec4(0.0, far * far * uCurve, 0.0, 0.0));
}
`;
const FRAG = /* glsl */ `
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform float uNight;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec4 vWall;
varying vec3 vColor;
${FOG_GLSL}
${HASH_GLSL}
void main() {
  vec3 col = vColor;
  float dist = length(vWorld - cameraPosition), near = 1.0 - smoothstep(900.0, 2200.0, dist), kind = floor(vWall.z + 0.5);
  float x = vWall.x, y = vWall.y, glass = 0.0, lit = 0.0, id = 0.0;
  if (kind < 0.5) {
    // flat roofs: sheets, seams and a few vents
    col *= 0.93 + 0.14 * hash12(floor(vWorld.xz / 6.0)) * near;
  } else if (kind < 1.5) {
    // brick piers with tall windows between them, one row per 5.5 m floor
    vec2 f = fract(vec2(x / 6.4, y / 5.5)), cell = floor(vec2(x / 6.4, y / 5.5));
    glass = step(0.2, f.x) * step(f.x, 0.8) * step(0.16, f.y) * step(f.y, 0.78) * step(0.0, y) * step(y, vWall.w - 1.0);
    col *= 1.0 - 0.1 * step(0.94, fract(y * 1.6)) * near;
    col = mix(col, col * 1.35, step(0.9, f.y) * step(0.5, y)); // pale band between floors
    id = hash12(cell);
  } else if (kind < 2.5) {
    vec2 f = fract(vec2(x / 3.2, y / 3.2)), cell = floor(vec2(x / 3.2, y / 3.2));
    glass = step(0.22, f.x) * step(f.x, 0.78) * step(0.32, f.y) * step(f.y, 0.78) * step(0.0, y) * step(y, vWall.w - 0.6);
    id = hash12(cell + 7.0);
  } else if (kind < 3.5) {
    // corrugated sheet
    col *= 1.0 + 0.09 * sin(x * 8.0) * (1.0 - smoothstep(60.0, 260.0, dist));
  } else if (kind < 4.5) {
    // sliding door leaves with a row of panes
    float leaf = fract(x / 7.0);
    col *= 1.0 - 0.3 * step(0.97, leaf) * near;
    glass = step(0.1, leaf) * step(leaf, 0.9) * step(0.74, y / vWall.w) * step(y / vWall.w, 0.86) * 0.8;
    id = hash12(vec2(floor(x / 7.0), 3.0));
  } else if (kind < 5.5) {
    glass = step(0.42, fract(x / 4.0)) * step(fract(x / 4.0), 0.6) * step(0.35, fract(y / 3.6)) * step(fract(y / 3.6), 0.75) * step(0.0, y);
    id = hash12(floor(vec2(x / 4.0, y / 3.6)));
  } else if (kind < 6.5) {
    glass = step(0.06, fract(x / 2.2));
    id = 0.4;
  }
  glass *= near;
  lit = glass * step(0.35, id);
  col = mix(col, vec3(0.085, 0.11, 0.13), glass * 0.92);
  if (kind > 0.5) col *= mix(0.78, 1.0, smoothstep(0.0, 4.0, y));
  col = pow(col, vec3(1.4)) * 1.12;
  vec3 N = normalize(vNormal);
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5);
  vec3 c = col * (uSunColor * max(dot(N, uSunDir), 0.0) + amb);
  // panes mirror the sky
  vec3 V = normalize(vWorld - cameraPosition);
  c += glass * uAmbSky * (0.1 + 0.5 * pow(1.0 - abs(dot(V, N)), 3.0));
  // lit windows, and floodlight spilling up the walls from the apron
  c += uNight * (vec3(1.0, 0.74, 0.44) * lit * 1.1 + col * vec3(1.0, 0.8, 0.55) * 0.5 * (kind > 0.5 ? exp(-max(y, 0.0) / 9.0) : 0.05));
  gl_FragColor = vec4(applyFog(c, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

type RGB = [number, number, number];
const BRICKS: RGB = [0.41, 0.265, 0.215], TILES: RGB = [0.36, 0.25, 0.21], CONCRETE: RGB = [0.42, 0.405, 0.38], PALE: RGB = [0.56, 0.545, 0.515], STEEL: RGB = [0.5, 0.52, 0.53], BLUE: RGB = [0.24, 0.33, 0.43], DARK: RGB = [0.2, 0.2, 0.2];

/** Collects triangles in metres from a centre, each remembering whose ground it stands on. */
class Shell {
  pos: number[] = []; nor: number[] = []; col: number[] = []; wall: number[] = []; owner: number[] = [];
  who = 0;
  tri(p: number[], n: number[], c: RGB, w: number[][]): void {
    this.pos.push(...p);
    for (let i = 0; i < 3; i++) { this.nor.push(n[0], n[1], n[2]); this.col.push(c[0], c[1], c[2]); this.wall.push(...w[i]); this.owner.push(this.who); }
  }
  /** Corners a, b at the bottom and c, d above b and a. s: metres along the wall at a. */
  quad(a: number[], b: number[], c: number[], d: number[], col: RGB, kind: number, s = 0, top = Math.max(c[1], d[1])): void {
    // from the diagonals, so a side of no length (a triangle) still faces somewhere
    const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(n[0], n[1], n[2]) || 1, len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const N = n.map((k) => k / l), A = [s, a[1], kind, top], B = [s + len, b[1], kind, top], C = [s + len, c[1], kind, top], D = [s, d[1], kind, top];
    this.tri([...a, ...b, ...c], N, col, [A, B, C]);
    this.tri([...a, ...c, ...d], N, col, [A, C, D]);
  }
  /** Walls round a ring (counter-clockwise from above) from y0 to y1, and a lid. */
  prism(ring: number[][], y0: number, y1: number, col: RGB, kind: number, lid: RGB | null, upper = ring): void {
    let s = 0;
    ring.forEach((a, i) => {
      const k = (i + 1) % ring.length, b = ring[k], c = upper[k], d = upper[i];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]], col, kind, s);
      s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    });
    if (lid) this.lid(upper, y1, lid);
  }
  lid(ring: number[][], y: number, col: RGB): void {
    const pts = ring.map((p) => new THREE.Vector2(p[0], -p[1]));
    for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) {
      // face up, whichever way the triangle came out
      const [a, b, c] = t.map((i) => ring[i]), up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0, o = up ? [a, b, c] : [a, c, b];
      this.tri(o.flatMap((p) => [p[0], y, p[1]]), [0, 1, 0], col, o.map(() => [0, y, ROOF, y]));
    }
  }
}

/** A ring as corner pairs around a centre, in the order that makes walls face out. */
function corners(r: Line, cx: number, cz: number): number[][] {
  const out: number[][] = [];
  let a = 0;
  for (let i = 0; i < r.length; i += 2) {
    out.push([r[i] - cx, r[i + 1] - cz]);
    const j = (i + 2) % r.length;
    a += r[i] * r[j + 1] - r[j] * r[i + 1];
  }
  return a > 0 ? out.reverse() : out;
}

/** The ring pushed out by d metres (corners cut short where they are sharp). */
function grown(ring: number[][], d: number): number[][] {
  return ring.map((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1;
    const n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1], n2 = [-(b[1] - p[1]) / l2, (b[0] - p[0]) / l2];
    const m = [n1[0] + n2[0], n1[1] + n2[1]], k = Math.min(1.6, 2 / Math.max(0.2, m[0] * m[0] + m[1] * m[1]));
    return [p[0] + m[0] * k * d, p[1] + m[1] * k * d];
  });
}

/** The rectangle along the longest wall: middle, direction of its long side, and half sizes. */
function frame(ring: number[][]) {
  let best = 0, ang = 0;
  ring.forEach((p, i) => { const b = ring[(i + 1) % ring.length], l = Math.hypot(b[0] - p[0], b[1] - p[1]); if (l > best) { best = l; ang = Math.atan2(b[1] - p[1], b[0] - p[0]); } });
  const c = Math.cos(ang), s = Math.sin(ang), A = ring.map((p) => p[0] * c + p[1] * s), B = ring.map((p) => p[1] * c - p[0] * s);
  const a0 = Math.min(...A), a1 = Math.max(...A), b0 = Math.min(...B), b1 = Math.max(...B), a = (a0 + a1) / 2, b = (b0 + b1) / 2;
  return { x: a * c - b * s, z: a * s + b * c, c, s, ha: (a1 - a0) / 2, hb: (b1 - b0) / 2 };
}

/** Where a building's doors should face: 0..3 quarter turns from its long side, toward the nearest big pavement. */
function doorSide(b: AirportBuilding, f: ReturnType<typeof frame>, pave: Pavement): number {
  let best = 1, most = -Infinity;
  for (let q = 0; q < 4; q++) {
    const half = q % 2 ? f.hb : f.ha, dx = q % 2 ? -f.s : f.c, dz = q % 2 ? f.c : f.s, sign = q < 2 ? 1 : -1;
    let sum = 0;
    for (const out of [12, 25, 40, 60]) sum += pavedAt(pave, b.x + f.x + dx * sign * (half + out), b.z + f.z + dz * sign * (half + out));
    if (sum > most) { most = sum; best = q; }
  }
  return best;
}

function build(shell: Shell, b: AirportBuilding, ring: number[][], pave: Pavement, r: () => number): void {
  const h = b.height, base = -5; // foundations reach below sloping ground
  if (b.kind === "hangar" || b.kind === "shed") {
    // a rounded sheet roof over the whole rectangle, with its doors toward the apron
    const f = frame(ring), q = doorSide(b, f, pave), t = q % 2 ? [-f.s, f.c] : [f.c, f.s], sign = q < 2 ? 1 : -1, out = [t[0] * sign, t[1] * sign], side = [out[1], -out[0]];
    const deep = q % 2 ? f.hb : f.ha, wide = q % 2 ? f.ha : f.hb, bays = Math.max(1, Math.round(wide / 24)), bay = wide / bays, steps = 8, rise = Math.min(bay * 0.36, h * 0.45);
    const at = (u: number, v: number, y: number) => [f.x + side[0] * u + out[0] * v, y, f.z + side[1] * u + out[1] * v];
    const roof = b.kind === "shed" ? STEEL : r() < 0.5 ? BLUE : STEEL, eave = h - rise, lip = 1.2;
    shell.quad(at(wide, deep, base), at(wide, -deep, base), at(wide, -deep, eave), at(wide, deep, eave), PALE, METAL);
    shell.quad(at(-wide, -deep, base), at(-wide, deep, base), at(-wide, deep, eave), at(-wide, -deep, eave), PALE, METAL);
    shell.quad(at(wide, -deep, base), at(-wide, -deep, base), at(-wide, -deep, eave), at(wide, -deep, eave), PALE, METAL);
    shell.quad(at(-wide, deep, base), at(wide, deep, base), at(wide, deep, eave), at(-wide, deep, eave), b.kind === "shed" ? PALE : CONCRETE, DOOR);
    for (let n = 0; n < bays; n++) {
      const mid = -wide + bay * (2 * n + 1), arc = (i: number) => { const a = Math.PI * (i / steps); return [mid - Math.cos(a) * bay, eave + Math.sin(a) * rise]; };
      for (let i = 0; i < steps; i++) {
        const [u0, y0] = arc(i), [u1, y1] = arc(i + 1);
        shell.quad(at(u0, deep + lip, y0), at(u1, deep + lip, y1), at(u1, -deep - lip, y1), at(u0, -deep - lip, y0), roof, METAL);
        for (const end of [1, -1]) {
          const p = [at(u0, deep * end, eave), at(u1, deep * end, eave), at(u1, deep * end, y1), at(u0, deep * end, y0)];
          if (end > 0) shell.quad(p[0], p[1], p[2], p[3], PALE, PLAIN); else shell.quad(p[1], p[0], p[3], p[2], PALE, PLAIN);
        }
      }
    }
  } else if (b.kind === "tower") {
    const n = ring.length, R = ring.reduce((s, p) => s + Math.hypot(p[0], p[1]), 0) / n;
    const round = (k: number) => Array.from({ length: 12 }, (_, i) => [Math.cos((-i * Math.PI) / 6) * k, Math.sin((-i * Math.PI) / 6) * k]);
    const shaft = Math.max(2.8, Math.min(4.2, R * 0.6)), cab = shaft * 1.35;
    shell.prism(round(shaft), base, h - 6, PALE, SHAFT, null);
    shell.prism(round(shaft), h - 6, h - 4.2, CONCRETE, PLAIN, CONCRETE, round(cab * 1.12)); // flared balcony
    shell.prism(round(cab), h - 4.2, h - 1, PALE, CAB, null, round(cab * 1.12));
    shell.prism(round(cab * 1.25), h - 1, h - 0.3, BRICKS, PLAIN, CONCRETE);
    shell.prism(round(0.25), h - 0.3, h + 5, DARK, PLAIN, DARK);
  } else if (b.kind === "terminal") {
    shell.prism(ring, base, h, BRICKS, BRICK, null);
    // a tiled roof edge that overhangs the walls, and a lower middle
    const eave = grown(ring, 1.5);
    shell.prism(ring, h - 0.9, h - 0.85, TILES, PLAIN, null, eave);
    shell.prism(eave, h - 0.85, h + 0.5, TILES, PLAIN, TILES, grown(ring, -0.4));
  } else {
    const brick = r() < 0.3, tin = r() < 0.3;
    shell.prism(ring, base, h, brick ? BRICKS : r() < 0.5 ? PALE : CONCRETE, OFFICE, tin ? BLUE : CONCRETE);
    if (!tin) shell.prism(ring, h, h + 0.7, CONCRETE, PLAIN, null);
  }
}

/** Blue lights along taxiway edges and white ones along the lead-in lines, every 40 m. */
function lampSpots(a: Airport, pave: Pavement): Array<[number, number]> {
  const out: Array<[number, number]> = [], step = 40;
  for (const t of a.taxiways) {
    let left = step / 2;
    for (let i = 2; i < t.line.length; i += 2) {
      const ax = t.line[i - 2], az = t.line[i - 1], dx = t.line[i] - ax, dz = t.line[i + 1] - az, len = Math.hypot(dx, dz);
      for (; left < len; left += step) for (const s of [-1, 1]) {
        const x = ax + (dx * left - dz * s * (t.half + 1.5)) / len, z = az + (dz * left + dx * s * (t.half + 1.5)) / len;
        if (pavedAt(pave, x, z) < 0 && !out.some((o) => Math.hypot(o[0] - x, o[1] - z) < 14)) out.push([x, z]);
      }
      left -= len;
    }
  }
  return out;
}

const LAMP_VERT = /* glsl */ `
uniform float uNight;
varying float vOn;
void main() {
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  vOn = uNight * (1.0 - smoothstep(3500.0, 6000.0, -p.z));
  gl_PointSize = clamp(900.0 / max(-p.z, 1.0), 1.6, 9.0);
  gl_Position = projectionMatrix * p;
}
`;
const LAMP_FRAG = /* glsl */ `
varying float vOn;
void main() {
  gl_FragColor = vec4(vec3(0.12, 0.32, 1.6) * vOn * smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5)), 1.0);
  #include <colorspace_fragment>
}
`;

export interface ParkedModels { airliner: THREE.BufferGeometry; turboprop: THREE.BufferGeometry; paint: THREE.Material }

/**
 * An airport's buildings, parked aircraft (scenery: they never move), windsocks and taxiway lights. Its pavement is
 * drawn by the ground shader, from drawPavement's picture.
 */
export class AirportScene {
  readonly group = new THREE.Group();
  private readonly x: number;
  private readonly z: number;
  private readonly shell: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly owner: number[];
  private readonly planes: THREE.InstancedMesh[] = [];
  private readonly parked: Array<{ mesh: THREE.InstancedMesh; i: number; x: number; z: number; heading: number }> = [];
  private readonly lamps: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly spots: Array<[number, number]>;
  private readonly socks: THREE.Mesh[] = [];
  private readonly shade = new THREE.MeshBasicMaterial({ color: 0x0a0c10, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  private readonly night = { value: 0 };
  private readonly disposables: Array<{ dispose(): void }> = [];
  /** Things standing on finished ground so far, and when to look again (ms). */
  private settled = -1;
  private nextLook = 0;

  /** taken: places (x, z) the moving traffic uses, kept clear of parked aircraft. */
  constructor(env: Environment, private readonly curve: number, private readonly airport: Airport, pave: Pavement, models: ParkedModels, taken: Array<{ x: number; z: number }>) {
    const a = airport, r = rng(5), shell = new Shell();
    this.x = pave.x + pave.w / 2;
    this.z = pave.z + pave.h / 2;
    this.group.position.set(this.x, 0, this.z);
    this.group.name = "airport";
    a.buildings.forEach((b, i) => {
      shell.who = i;
      const from = shell.pos.length;
      build(shell, b, corners(b.ring, b.x, b.z), pave, r);
      for (let k = from; k < shell.pos.length; k += 3) { shell.pos[k] += b.x - this.x; shell.pos[k + 2] += b.z - this.z; }
    });
    this.owner = shell.owner;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(shell.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(shell.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(shell.col, 3));
    g.setAttribute("aWall", new THREE.Float32BufferAttribute(shell.wall, 4));
    g.setAttribute("aGround", new THREE.Float32BufferAttribute(new Float32Array(shell.owner.length), 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1330, 0), Math.hypot(pave.w, pave.h) / 2 + 400);
    this.shell = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...env.uniforms, uCurve: { value: curve } }, vertexShader: VERT, fragmentShader: FRAG, vertexColors: true }));
    this.group.add(this.shell);
    this.disposables.push(g, this.shell.material);

    for (const kind of ["airliner", "turboprop"] as const) {
      const at = a.stands.filter((s, i) => s.kind === kind && i % 5 !== 2 && !taken.some((t) => Math.hypot(t.x - s.x, t.z - s.z) < 48));
      if (!at.length) continue;
      const mesh = new THREE.InstancedMesh(models[kind], models.paint, at.length);
      mesh.frustumCulled = false;
      at.forEach((s, i) => {
        // the nose stops short of the end of the line; models are centred on their wings
        const back = kind === "airliner" ? 24 : 4;
        this.parked.push({ mesh, i, x: s.x - Math.sin(s.heading) * back, z: s.z + Math.cos(s.heading) * back, heading: s.heading });
      });
      // their shade on the apron: a dark fuselage, wing and tail lying flat
      const [long, fat, span, chord] = kind === "airliner" ? [34, 4, 31, 5.5] : [14, 2, 19, 2], flat = (w: number, d: number, z: number) => [-w / 2, 0.12, z - d / 2, -w / 2, 0.12, z + d / 2, w / 2, 0.12, z - d / 2, w / 2, 0.12, z - d / 2, -w / 2, 0.12, z + d / 2, w / 2, 0.12, z + d / 2];
      const sg = new THREE.BufferGeometry();
      sg.setAttribute("position", new THREE.Float32BufferAttribute([...flat(fat, long, 0), ...flat(span, chord, 1), ...flat(span * 0.36, chord * 0.6, long * 0.45)], 3));
      const shade = new THREE.InstancedMesh(sg, this.shade, at.length);
      shade.frustumCulled = false;
      shade.instanceMatrix = mesh.instanceMatrix;
      this.planes.push(mesh, shade);
      this.group.add(mesh, shade);
      this.disposables.push(mesh, shade, sg);
    }

    this.spots = lampSpots(a, pave);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.spots.length * 3), 3));
    this.lamps = new THREE.Points(lg, new THREE.ShaderMaterial({ uniforms: { uNight: this.night }, vertexShader: LAMP_VERT, fragmentShader: LAMP_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.lamps.frustumCulled = false;
    this.group.add(this.lamps);
    this.disposables.push(lg, this.lamps.material);

    const cloth = new THREE.MeshLambertMaterial({ color: 0xd9582b, side: THREE.DoubleSide }), sock = new THREE.CylinderGeometry(0.28, 0.5, 3.6, 10, 1, true).rotateZ(Math.PI / 2 - 0.22).translate(1.8, 6.1, 0);
    const steel = new THREE.MeshLambertMaterial({ color: 0xc8ccd0 }), pole = new THREE.CylinderGeometry(0.07, 0.1, 7, 6).translate(0, 3, 0);
    for (let i = 0; i < a.windsocks.length; i += 2) {
      const m = new THREE.Mesh(pole, steel);
      m.add(new THREE.Mesh(sock, cloth));
      m.position.set(a.windsocks[i] - this.x, 0, a.windsocks[i + 1] - this.z);
      m.rotation.y = -0.36;
      this.socks.push(m);
      this.group.add(m);
    }
    this.disposables.push(cloth, sock, steel, pole, this.shade);
  }

  /** Puts everything on the ground. Runs again while finer ground is still arriving. */
  private settle(ground: Ground): void {
    const a = this.airport, things = [...a.buildings, ...this.parked];
    const fine = things.reduce((n, t) => n + (ground.finestAt(t.x, t.z) ? 1 : 0), 0);
    if (fine === this.settled) return;
    this.settled = fine;
    // a building stands on the average ground around its walls
    const level = a.buildings.map((b) => {
      let sum = 0;
      for (let i = 0; i < b.ring.length; i += 2) sum += ground.heightAt(b.ring[i], b.ring[i + 1]);
      return sum / (b.ring.length / 2);
    });
    const g = this.shell.geometry.getAttribute("aGround") as THREE.BufferAttribute;
    for (let i = 0; i < this.owner.length; i++) g.setX(i, level[this.owner[i]]);
    g.needsUpdate = true;
    const m = new THREE.Matrix4(), e = new THREE.Euler(0, 0, 0, "YXZ"), q = new THREE.Quaternion(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (const s of this.parked) {
      const fx = Math.sin(s.heading) * 8, fz = -Math.cos(s.heading) * 8, pitch = Math.atan2(ground.heightAt(s.x + fx, s.z + fz) - ground.heightAt(s.x - fx, s.z - fz), 16);
      s.mesh.setMatrixAt(s.i, m.compose(p.set(s.x - this.x, ground.heightAt(s.x, s.z), s.z - this.z), q.setFromEuler(e.set(pitch, -s.heading, 0)), one));
    }
    for (const mesh of this.planes) mesh.instanceMatrix.needsUpdate = true;
    const l = this.lamps.geometry.getAttribute("position") as THREE.BufferAttribute;
    this.spots.forEach(([x, z], i) => l.setXYZ(i, x - this.x, ground.heightAt(x, z) + 0.5, z - this.z));
    l.needsUpdate = true;
    for (const s of this.socks) s.position.y = ground.heightAt(s.position.x + this.x, s.position.z + this.z);
  }

  /** parked: show the aircraft on the stands (not while live aircraft are shown, so nobody takes scenery for a real one). */
  update(cam: THREE.Vector3, ground: Ground, night: number, parked: boolean): void {
    const d = Math.hypot(cam.x - this.x, cam.z - this.z);
    this.group.visible = d < SEEN;
    if (!this.group.visible) return;
    const now = performance.now();
    if (now > this.nextLook) { this.nextLook = now + 400; this.settle(ground); }
    for (const m of this.planes) { m.visible = parked && d < PLANES_SEEN; m.position.y = -d * d * this.curve; }
    this.night.value = night;
    this.lamps.visible = night > 0.05;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}

/** The pavement picture as a texture, and where it lies: x, z and one over its size. */
export function pavementTexture(p: Pavement): { texture: THREE.DataTexture; rect: THREE.Vector4 } {
  const texture = new THREE.DataTexture(p.data, p.width, p.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { texture, rect: new THREE.Vector4(p.x, p.z, 1 / p.w, 1 / p.h) };
}
