import * as THREE from "three";
import { AIRCRAFT, applyMod, luminance, paintKey, skinDef, type AircraftId, type AircraftShape, type PaintMod, type SkinDef, type SkinId } from "./catalog";

/** Flat polygon (x, z) pairs extruded into a thin slab lying in the XZ plane. */
function slab(points: Array<[number, number]>, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelThickness: thickness * 0.4, bevelSize: 0.04, bevelSegments: 1 });
  g.rotateX(Math.PI / 2);
  g.translate(0, thickness / 2, 0);
  return g;
}

/**
 * Guard against zero-length normals (lathe poles, cone tips with zero-area triangles): normalising
 * zero in a lighting shader yields NaN pixels, which the HDR bloom would spread into a block.
 */
function repairNormals(g: THREE.BufferGeometry): void {
  const n = g.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const pos = g.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!n || !pos) return;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i), z = n.getZ(i);
    const len = Math.hypot(x, y, z);
    if (len > 1e-4 && Number.isFinite(len)) continue;
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const l2 = Math.hypot(px, py, pz);
    if (l2 > 1e-4) n.setXYZ(i, px / l2, py / l2, pz / l2);
    else n.setXYZ(i, 0, 1, 0);
  }
  n.needsUpdate = true;
}

function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone();
  m.scale(-1, 1, 1);
  // scaling by -1 flips winding; restore it so faces stay front-facing
  const idx = m.getIndex();
  if (idx) {
    const a = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  } else {
    const pos = m.getAttribute("position") as THREE.BufferAttribute;
    const nrm = m.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 3) {
      for (const attr of [pos, nrm]) {
        if (!attr) continue;
        const x = attr.getX(i + 1), y = attr.getY(i + 1), z = attr.getZ(i + 1);
        attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2));
        attr.setXYZ(i + 2, x, y, z);
      }
    }
  }
  m.computeVertexNormals();
  return m;
}

const FLAME_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;
/**
 * Exhaust plume on an open cone: soft volumetric edges from the view angle, a temperature ramp
 * (blue-white at the nozzle, orange, then a fading red tail), turbulence scrolling downstream and
 * stationary shock diamonds along the axis. uPower drives brightness; the mesh length follows it.
 */
const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPower;
uniform float uDiamonds;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
float fh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float fn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fh(i), fh(i + vec2(1.0, 0.0)), f.x), mix(fh(i + vec2(0.0, 1.0)), fh(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  // clamped: interpolation can dip just below 0 at the tip, and pow() of a negative is NaN
  float along = clamp(1.0 - vUv.y, 0.0, 1.0); // 1 at the nozzle, 0 at the tip
  float x = 1.0 - along;
  // facing ratio: thick through the middle of the plume, transparent at its silhouette
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float body = pow(facing, 1.4);
  float u = vUv.x * 6.2831853;
  vec2 q = vec2(cos(u), sin(u)) * 1.7; // seamless around the cone
  float n = fn(q * 1.5 + vec2(0.0, x * 9.0 - uTime * 16.0)) * 0.6 + fn(q * 3.1 + vec2(4.0, x * 21.0 - uTime * 37.0)) * 0.4;
  // shock diamonds stand still in the flow: narrow bright knots that fade downstream
  float k = fract(x * 5.5 + 0.35) - 0.5;
  float diamonds = uDiamonds * exp(-k * k * 70.0) * pow(facing, 5.0) * smoothstep(0.85, 0.05, x);
  float temp = pow(along, 1.8); // 1 = hottest
  vec3 c = mix(uColorB * vec3(0.9, 0.5, 0.45), uColorB, smoothstep(0.0, 0.35, temp));
  c = mix(c, uColorA, smoothstep(0.35, 0.85, temp));
  c = mix(c, vec3(0.75, 0.82, 1.0), smoothstep(0.88, 1.0, temp) * 0.6);
  float a = pow(along, 1.25) * body * (0.55 + 0.65 * n) * uPower;
  vec3 col = c * a * 2.0 + vec3(1.0, 0.92, 0.8) * diamonds * uPower * 2.6;
  gl_FragColor = vec4(col, clamp(a + diamonds * uPower, 0.0, 1.0));
}
`;

const VAPOR_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vP;
varying vec3 vN;
varying vec3 vV;
void main() {
  vUv = uv;
  vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;
/**
 * Condensation: the vapour cone (uv.y runs from its apex to the sharp trailing shock) and the sheet
 * that forms over the wings in hard pulls (uv = span, chord). Both are noise-streaked along the
 * airflow, scroll aft with time and fade toward their edges, so they read as moist air, not a shell.
 */
const VAPOR_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAmount;
uniform float uKind; // 0 = cone, 1 = wing sheet
uniform vec3 uLight;
varying vec2 vUv;
varying vec3 vP;
varying vec3 vN;
varying vec3 vV;
float vh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vn(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(vh(i), vh(i + vec3(1,0,0)), f.x), mix(vh(i + vec3(0,1,0)), vh(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(vh(i + vec3(0,0,1)), vh(i + vec3(1,0,1)), f.x), mix(vh(i + vec3(0,1,1)), vh(i + vec3(1,1,1)), f.x), f.y), f.z);
}
void main() {
  vec3 q = vec3(vP.x * 2.2, vP.y * 2.2, vP.z * 0.5 - uTime * 9.0);
  float n = vn(q) * 0.6 + vn(q * 2.7 + 3.1) * 0.4;
  float a;
  if (uKind < 0.5) {
    float t = vUv.y; // 0 apex .. 1 trailing shock
    float facing = abs(dot(normalize(vN), normalize(vV)));
    // most of the vapour hugs the shock at the trailing rim; it is patchy, never a solid shell
    a = pow(t, 3.0) * smoothstep(1.0, 0.94, t) * mix(0.25, 1.0, 1.0 - facing) * smoothstep(0.3, 0.85, n);
  } else {
    float span = vUv.x, chord = vUv.y;
    a = smoothstep(0.0, 0.2, chord) * smoothstep(1.0, 0.55, chord) * smoothstep(0.0, 0.15, span) * smoothstep(1.0, 0.8, span);
    a *= smoothstep(0.25, 0.75, n + 0.15);
  }
  a *= uAmount;
  if (a < 0.003) discard;
  gl_FragColor = vec4(uLight * (0.85 + 0.25 * n), a * 0.8);
}
`;

/** Leading/trailing-edge z of a wing polygon at spanwise station x (null outside the wing). */
function chordAt(W: Array<[number, number]>, x: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < W.length; i++) {
    const a = W[i], b = W[(i + 1) % W.length];
    if ((x < Math.min(a[0], b[0])) || (x > Math.max(a[0], b[0])) || a[0] === b[0]) continue;
    const z = a[1] + (b[1] - a[1]) * ((x - a[0]) / (b[0] - a[0]));
    lo = Math.min(lo, z); hi = Math.max(hi, z);
  }
  return lo < hi ? [lo, hi] : null;
}

/** Shader uniforms of one jet's paint (kept so the jet can animate and re-tier it). */
interface PaintUniforms {
  uTime: { value: number };
  uDetail: { value: number };
}

/**
 * Paint: one MeshPhysicalMaterial whose look is computed per pixel in the aircraft's own model
 * space (code-built geometry has no UV layout, and model space keeps the livery glued to the jet as
 * it moves). Layers, in order: base pattern (camouflage, graphics, carbon, brushed metal...),
 * panel lines and rivets, wear and bare metal, dust/salt/dirt, exhaust soot, then the finish:
 * clearcoat, view-dependent thin-film colour, gold-leaf metal masks and glowing accents.
 */
function paintMaterial(skin: SkinDef, sootZ: number): { mat: THREE.MeshPhysicalMaterial; uniforms: PaintUniforms } {
  // glossy schemes get a lacquer clearcoat over the base; matte camouflage barely any
  const gloss = 1 - Math.min(1, Math.max(0, (skin.roughness - 0.25) / 0.5));
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, metalness: skin.metalness, roughness: skin.roughness,
    clearcoat: skin.clearcoat ?? 0.08 + gloss * 0.6, clearcoatRoughness: skin.clearcoatRoughness ?? 0.08 + (1 - gloss) * 0.3,
  });
  const grime = skin.grime ?? [0, 0];
  const uniforms = {
    uSootZ: { value: sootZ },
    uPattern: { value: skin.pattern as number },
    uScale: { value: skin.scale ?? 1 },
    uSeed: { value: ((skin.seed ?? 0) * 0.6180339) % 1 },
    uWear: { value: skin.wear ?? 0.5 },
    uIrid: { value: skin.iridescence ?? 0 },
    uGrime: { value: new THREE.Color(grime[0]) },
    uGrimeK: { value: grime[1] },
    uGlowC: { value: new THREE.Color(skin.glow?.[0] ?? 0) },
    uGlow: { value: skin.glow?.[1] ?? 0 },
    uTime: { value: 0 },
    uDetail: { value: 2 },
    uC1: { value: new THREE.Color(skin.colors[0]) },
    uC2: { value: new THREE.Color(skin.colors[1]) },
    uC3: { value: new THREE.Color(skin.colors[2]) },
  };
  if (skin.sheen) {
    mat.sheen = skin.sheen;
    mat.sheenRoughness = 0.4;
    mat.sheenColor = new THREE.Color(skin.colors[1]);
  }
  if (skin.iridescence) {
    mat.iridescence = skin.iridescence;
    mat.iridescenceIOR = 1.35;
    mat.iridescenceThicknessRange = [120, 420];
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPaintPos;\nvarying vec3 vPaintN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaintPos = position;\nvPaintN = normal;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vPaintPos;
varying vec3 vPaintN;
uniform float uPattern;
uniform float uSootZ;
uniform float uScale;
uniform float uSeed;
uniform float uWear;
uniform float uIrid;
uniform vec3 uGrime;
uniform float uGrimeK;
uniform vec3 uGlowC;
uniform float uGlow;
uniform float uTime;
uniform float uDetail;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
// set by paint() for the material stages that follow
float pMetalMask = 0.0;
float pRoughMul = 1.0;
vec3 pGlowV = vec3(0.0);
float pHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pHash(i), pHash(i + vec3(1,0,0)), f.x), mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), f.x), mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float pLine(float v) {
  float w = fwidth(v);
  float d = abs(fract(v) - 0.5);
  return (1.0 - smoothstep(w * 0.5, w * 1.5, 0.5 - d)) * (1.0 - smoothstep(0.04, 0.16, w));
}
// an anti-aliased thin line where v crosses c (width in v units, never thinner than a pixel)
float pThin(float v, float c, float w) {
  float aw = max(w, fwidth(v) * 1.2);
  return 1.0 - smoothstep(aw * 0.5, aw, abs(v - c));
}
float pTri(float x) { return 1.0 - abs(fract(x) * 2.0 - 1.0); }
vec3 paint(vec3 P0, vec3 N) {
  int pat = int(uPattern + 0.5);
  float under = smoothstep(0.2, -0.35, N.y);
  bool flatS = abs(N.y) > 0.55;
  // camouflage space (seeded, not mirrored) and graphic space (mirrored about the centreline)
  vec3 Pn = P0 / uScale + vec3(uSeed * 41.0, uSeed * 13.0, uSeed * 29.0);
  vec3 Pm = vec3(abs(P0.x), P0.y, P0.z) / uScale;
  vec3 col = uC1;
  if (pat == 0) {
    // solid, with a faint drift toward the second colour (charcoal highlights, gold microsurface)
    col = mix(uC1, uC2, pNoise(Pn * 0.6) * 0.35);
  } else if (pat == 1) {
    col = mix(uC1, uC2, under);
  } else if (pat == 2) {
    float n = pNoise(Pn * 0.34) * 0.65 + pNoise(Pn * 0.95 + 7.0) * 0.35;
    col = n < 0.43 ? uC2 : (n > 0.6 ? uC3 : uC1);
    col *= 0.94 + 0.12 * pNoise(Pn * 0.15 + 3.0); // uneven fading
  } else if (pat == 3) {
    float a = floor(dot(Pn.xz, vec2(0.8, 0.6)) * 0.42 + Pn.y * 0.3);
    float b = floor(dot(Pn.xz, vec2(-0.55, 0.83)) * 0.5);
    float h = pHash(vec3(a, b, 3.0));
    col = h < 0.34 ? uC1 : (h < 0.68 ? uC2 : uC3);
    col = mix(col, uC1, under * 0.6);
  } else if (pat == 4) {
    float s = sin(Pm.z * 2.3 + pNoise(Pm * 0.8) * 5.0 + Pm.x * 0.9);
    col = s > 0.55 ? uC2 : uC1;
    col = mix(col, uC3, under);
  } else if (pat == 5) {
    vec3 Q = floor(Pn * 2.4) / 2.4;
    float n = pNoise(Q * 0.45) * 0.75 + pHash(Q * 3.1) * 0.25;
    col = n < 0.42 ? uC2 : (n > 0.62 ? uC3 : uC1);
  } else if (pat == 6) {
    // naval: long flowing bands swept back along the airframe
    float w = Pm.z * 0.3 + Pm.y * 0.9 + Pm.x * 0.22 + pNoise(Pn * 0.22) * 3.2;
    float b = fract(w * 0.5);
    col = b < 0.4 ? uC1 : (b < 0.72 ? uC3 : uC2);
    col = mix(col, uC2, under * 0.7);
  } else if (pat == 7) {
    // aggressive chevrons pointing forward, edged with a thin bright line
    float ch = fract((Pm.z + Pm.x * 0.85) * 0.16 + 0.3 + uSeed);
    col = mix(uC1, uC2, step(ch, 0.24));
    col = mix(col, uC3, pThin(ch, 0.26, 0.012));
    col = mix(col, uC2, under * 0.85);
  } else if (pat == 8) {
    // urban: brick-offset rectangles, some split again
    vec2 q = (flatS ? Pn.xz : Pn.zy) * vec2(0.42, 0.28);
    q.y += floor(q.x) * 0.5;
    vec2 c = floor(q), f = fract(q);
    float h = pHash(vec3(c, 5.0));
    if (h > 0.55 && f.x > 0.5) h = pHash(vec3(c, 9.0));
    col = h < 0.45 ? uC1 : (h < 0.8 ? uC2 : uC3);
  } else if (pat == 9) {
    // carbon twill: alternating tows whose fibres run across each other, fading to an even
    // graphite where the weave is smaller than a pixel
    vec2 q = (flatS ? P0.xz : P0.zy) * 9.0 / uScale;
    vec2 c = floor(q), f = fract(q);
    float tw = step(2.0, mod(c.x + c.y, 4.0));
    float fiber = tw > 0.5 ? sin(f.y * 3.1416) : sin(f.x * 3.1416);
    float aa = 1.0 - smoothstep(0.25, 0.7, length(fwidth(q)));
    col = mix(uC1, uC2, mix(0.45, fiber * (tw > 0.5 ? 0.95 : 0.6), aa));
    pRoughMul = mix(1.0, 0.55 + 0.9 * (1.0 - fiber), aa);
  } else if (pat == 10) {
    // brushed titanium, heat-tinted in bands toward the tail
    float br = pNoise(vec3(P0.x * 40.0, P0.y * 40.0, P0.z * 0.6)) * 0.6 + pNoise(vec3(P0.x * 90.0, P0.y * 90.0, P0.z * 1.3)) * 0.4;
    col = uC1 * (0.85 + 0.3 * br);
    float heat = smoothstep(uSootZ - 8.0, uSootZ - 0.5, P0.z);
    float band = fract(P0.z * 0.35 + pNoise(Pn * 0.5) * 0.8);
    vec3 violet = vec3(0.42, 0.26, 0.52);
    vec3 tint = band < 0.333 ? mix(uC3, violet, band * 3.0) : (band < 0.666 ? mix(violet, uC2, (band - 0.333) * 3.0) : mix(uC2, uC3, (band - 0.666) * 3.0));
    col = mix(col, tint * (0.8 + 0.3 * br), heat * 0.85);
    pRoughMul = 0.8 + 0.5 * br;
  } else if (pat == 11) {
    // circuit: thin light traces on dark graphite, broken into segments, pulsing gently
    col = mix(uC1, uC2, under * 0.6);
    vec2 q = (flatS ? Pm.xz : Pm.zy) * 0.7;
    float g1 = step(0.4, pHash(vec3(floor(q.x * 0.5), floor(q.y), 2.0)));
    float g2 = step(0.55, pHash(vec3(floor(q.x), floor(q.y * 0.5), 7.0)));
    float L = max(pThin(fract(q.y), 0.5, 0.035) * g1, pThin(fract(q.x), 0.5, 0.035) * g2);
    L *= 1.0 - under * 0.7;
    col = mix(col, uC3 * 0.35, L);
    float pulse = 0.65 + 0.35 * sin(uTime * 2.0 - P0.z * 0.8);
    pGlowV = uGlowC * uGlow * L * pulse;
  } else if (pat == 12) {
    // Himalayan ridgelines: slate rock with glacier-blue snowfields under a snow-white sky.
    // Along the body sides they rise from the belly; on the wings they rise from the trailing edge.
    vec2 uv = flatS ? vec2(Pm.x * 1.1, (uSootZ / uScale - Pm.z) - 2.6) : vec2(Pm.z, Pm.y + 1.05);
    float x = uv.x * 0.45 + uSeed * 5.0;
    float ridge = pow(pTri(x), 1.4) * 1.1 + pTri(x * 2.3 + 0.4) * 0.38 + pNoise(vec3(uv.x * 1.7, 0.0, 1.0)) * 0.22;
    float h = uv.y;
    float rock = 1.0 - smoothstep(ridge - 0.02, ridge + 0.02, h);
    float snow = smoothstep(ridge * 0.62 - 0.03, ridge * 0.62 + 0.03, h + pNoise(vec3(uv * 6.0, 2.0)) * 0.12);
    vec3 mtn = mix(uC3, mix(uC2, uC1, 0.35), snow);
    col = mix(uC1, mtn, rock);
    col = mix(col, uC3 * 0.7, pThin(h, ridge, 0.02) * 0.8);
    col = mix(col, mix(uC1, uC3, 0.25), under);
  } else if (pat == 13) {
    // golden dragon: a scaled body winding along each side, filigree swirls on the wings
    float gold = 0.0;
    if (!flatS) {
      float path = sin(Pm.z * 0.32 + uSeed * 6.0) * 0.45 + 0.05;
      float d = Pm.y - path;
      float band = 1.0 - smoothstep(0.31, 0.35, abs(d));
      vec2 sq = vec2(Pm.z * 3.2, d * 3.2);
      sq.x += mod(floor(sq.y), 2.0) * 0.5;
      float sc = smoothstep(0.38, 0.48, length(fract(sq) - vec2(0.5, 0.0)));
      col = mix(col, uC3 * 0.5, band * 0.7);
      gold = max(band * sc * 0.9, pThin(abs(d), 0.34, 0.025));
    } else if (N.y > 0.0) {
      float f = pNoise(Pm * 0.45) * 8.0;
      gold = pThin(fract(f), 0.5, 0.06) * step(0.5, pNoise(Pm * 0.2 + 3.0));
    }
    col = mix(col, uC2, gold);
    pMetalMask = gold;
  } else if (pat == 14) {
    // phoenix flames licking back from the front of the body and the wing roots
    float t = flatS ? (Pm.z + 2.5 - Pm.x * 0.35) : (Pm.z + 6.5);
    float v = flatS ? Pm.x : Pm.y;
    float tongue = 3.0 + 2.2 * abs(sin(v * 2.6 + 1.3 + uSeed * 4.0)) + pNoise(vec3(v * 3.0, Pm.z * 0.3, 0.0)) * 1.3;
    float flame = (1.0 - smoothstep(tongue - 0.12, tongue, t)) * smoothstep(-3.0, -2.0, t);
    float grad = clamp(t / tongue, 0.0, 1.0);
    vec3 orange = vec3(1.0, 0.45, 0.08);
    vec3 fc = grad < 0.45 ? mix(uC2, orange, grad / 0.45) : mix(orange, uC3, (grad - 0.45) / 0.55);
    col = mix(uC1, fc, flame * (1.0 - under * 0.6));
    col = mix(col, uC1 * 0.6, pThin(t, tongue - 0.06, 0.05) * 0.8);
    pGlowV = uGlowC * uGlow * flame * pow(1.0 - grad, 2.0) * (1.0 - under);
    pMetalMask = flame * (1.0 - grad) * 0.6;
  } else if (pat == 15) {
    // jungle: dense, domain-warped organic shapes
    vec3 q = Pn * 0.55;
    q += vec3(pNoise(q * 0.8), pNoise(q * 0.8 + 5.2), pNoise(q * 0.8 + 9.7)) * 2.2;
    float n = pNoise(q * 1.3) * 0.7 + pNoise(q * 3.1) * 0.3;
    col = n < 0.4 ? uC2 : (n < 0.52 ? uC1 : (n < 0.64 ? uC3 : mix(uC1, uC2, 0.5) * 0.8));
  } else if (pat == 16) {
    // arctic shards: big triangles in high contrast, with a frosty sparkle
    vec2 q = vec2(dot(Pn.xz, vec2(0.83, 0.55)) + Pn.y * 0.4, dot(Pn.xz, vec2(-0.5, 0.86)) - Pn.y * 0.3) * 0.2;
    vec2 c = floor(q), f = fract(q);
    float h = pHash(vec3(c, step(f.x, f.y) + 11.0));
    col = h < 0.5 ? uC1 : (h < 0.78 ? uC2 : uC3);
    pRoughMul = 1.0 - 0.35 * step(0.94, pHash(floor(P0 * 40.0))) * uDetail * 0.5;
  } else {
    // tonal stealth panels: each panel a slightly different charcoal
    float cell = pHash(vec3(floor(P0.z * 0.52), floor(P0.x * 0.47 + 0.25), floor(P0.y * 0.6)));
    col = mix(mix(uC3, uC2, cell), uC1, 0.5);
    pRoughMul = 0.9 + 0.2 * cell;
  }
  // panel lines, rivet rows beside them, and a little mottling
  float lines = max(pLine(P0.z * 0.52), pLine(P0.x * 0.47 + 0.25));
  col *= 1.0 - 0.28 * lines;
  if (uDetail > 0.5) {
    float riv = pLine(P0.z * 0.52 + 0.06) * (1.0 - smoothstep(0.08, 0.2, abs(fract(P0.x * 5.0) - 0.5)));
    col *= 1.0 - 0.18 * riv;
  }
  col *= 0.93 + 0.14 * pNoise(P0 * 1.6);
  // dust, salt or dirt settling on the upper surfaces and in streaks along the airflow
  if (uGrimeK > 0.0) {
    float g = smoothstep(-0.1, 0.8, N.y) * (0.45 + 0.55 * pNoise(vec3(P0.x * 2.0, P0.y * 2.0, P0.z * 0.35)));
    col = mix(col, uGrime, clamp(g * uGrimeK, 0.0, 1.0));
  }
  // exhaust soot creeping forward from the nozzles, streaked by the airflow
  float soot = smoothstep(uSootZ - 2.6, uSootZ + 0.2, P0.z) * (0.55 + 0.45 * pNoise(vec3(P0.x * 3.0, P0.y * 3.0, P0.z * 0.4)));
  col *= 1.0 - 0.55 * soot;
  return col;
}
// wear: fine streaks along the airflow rubbed to bare metal, more on worn paints
float paintWear(vec3 P) {
  return smoothstep(0.78, 0.86, pNoise(vec3(P.x * 7.0, P.y * 7.0, P.z * 0.45)) * 0.7 + pNoise(P * 0.8) * 0.3) * clamp(uWear * 2.0, 0.0, 1.5);
}
// thin-film colour: the palette slides with the viewing angle (aurora, pearl)
vec3 paintIrid(vec3 base, vec3 N, vec3 V) {
  float ft = 1.0 - abs(dot(N, V));
  float ph = fract(ft * 2.2 + dot(vPaintPos, vec3(0.04, 0.06, 0.03)));
  vec3 pal = ph < 0.333 ? mix(uC1, uC2, ph * 3.0) : (ph < 0.666 ? mix(uC2, uC3, (ph - 0.333) * 3.0) : mix(uC3, uC1, (ph - 0.666) * 3.0));
  float lum = max(dot(base, vec3(0.333)), 0.05);
  return mix(base, pal * (lum / max(dot(pal, vec3(0.333)), 0.05)), uIrid * (0.35 + 0.65 * ft));
}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= paint(vPaintPos, normalize(vPaintN));\nfloat pWear = paintWear(vPaintPos);\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.63, 0.65), min(pWear, 1.0) * 0.5);")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * (0.78 + 0.44 * pNoise(vPaintPos * 2.1)) * pRoughMul - pWear * 0.18, 0.04, 1.0);\nroughnessFactor = mix(roughnessFactor, 0.24, pMetalMask);")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 1.0, pMetalMask);\nmetalnessFactor = mix(metalnessFactor, 0.9, min(pWear, 1.0) * 0.6);")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nif (uIrid > 0.001) diffuseColor.rgb = paintIrid(diffuseColor.rgb, normal, normalize(vViewPosition));")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += pGlowV;");
  };
  mat.customProgramCacheKey = () => "jet-paint-v2";
  return { mat, uniforms };
}

/**
 * Engine can: bare metal with heat tint toward the exit (straw, bronze, then blued titanium at the
 * lip) and the seams between the nozzle petals. Shared by every jet.
 */
let nozzleCanvas: HTMLCanvasElement | null = null;
function nozzleTexture(): THREE.Texture {
  if (!nozzleCanvas && typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = 128; c.height = 64;
    const g = c.getContext("2d")!;
    // canvas top = uv.y 1 = the exit lip (cylinder top is rotated to face aft)
    const grd = g.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, "#3d4660");
    grd.addColorStop(0.18, "#5a4a6a");
    grd.addColorStop(0.35, "#8a6a44");
    grd.addColorStop(0.55, "#9c8a62");
    grd.addColorStop(0.8, "#6d6f73");
    grd.addColorStop(1, "#55585d");
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 64);
    g.fillStyle = "rgba(10,10,14,0.55)";
    for (let i = 0; i < 16; i++) g.fillRect(i * 8, 0, 1, 64);
    g.fillStyle = "rgba(255,255,255,0.08)";
    for (let i = 0; i < 16; i++) g.fillRect(i * 8 + 2, 0, 2, 64);
    nozzleCanvas = c;
  }
  const tex = nozzleCanvas ? new THREE.CanvasTexture(nozzleCanvas) : new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export interface JetLook {
  aircraft?: AircraftId;
  /** A player paint scheme, or a custom one (the hostile force). */
  skin?: SkinId | SkinDef;
  /** Accent colour: wingtips, spine stripe and fin band (the player's colour). */
  accent?: number;
  /** National markings on the fin (not on the hostile force). */
  flag?: boolean;
  /** The player's validated overrides on a registry paint. */
  mod?: PaintMod;
}

/**
 * A code-built jet (nose toward -Z), shaped by its aircraft type and painted by its skin. Control
 * surfaces, landing gear, afterburner and navigation lights are animated from the flight model.
 */
export class JetModel {
  readonly group = new THREE.Group();
  readonly wingtipL = new THREE.Vector3();
  readonly wingtipR = new THREE.Vector3();
  readonly nozzle = new THREE.Vector3();
  readonly aircraft: AircraftId;
  readonly skinKey: string;
  private aileronL = new THREE.Group();
  private aileronR = new THREE.Group();
  private elevL = new THREE.Group();
  private elevR = new THREE.Group();
  private rudders: THREE.Group[] = [];
  private gearNose = new THREE.Group();
  private gearL = new THREE.Group();
  private gearR = new THREE.Group();
  private flames: Array<{ outer: THREE.Mesh; inner: THREE.Mesh }> = [];
  private flameUniforms = { uTime: { value: 0 }, uPower: { value: 0 }, uDiamonds: { value: 0 }, uColorA: { value: new THREE.Color(1.0, 0.82, 0.55) }, uColorB: { value: new THREE.Color(1.0, 0.34, 0.08) } };
  private innerUniforms = { uTime: this.flameUniforms.uTime, uPower: { value: 0 }, uDiamonds: { value: 0 }, uColorA: { value: new THREE.Color(0.92, 0.95, 1.0) }, uColorB: { value: new THREE.Color(0.38, 0.5, 1.0) } };
  private nozzleGlow: THREE.MeshBasicMaterial;
  private navMats: THREE.MeshBasicMaterial[] = [];
  private disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private textures: THREE.Texture[] = [];
  private paintU!: PaintUniforms;
  private paintMat!: THREE.MeshPhysicalMaterial;
  private irid = 0;
  private skin!: SkinDef;
  private sheen = 0;
  private blades: THREE.Object3D[] = [];
  private propDisc: THREE.MeshBasicMaterial | null = null;
  private vaporCone: THREE.Mesh | null = null;
  private vaporWing: THREE.Mesh | null = null;
  private coneUniforms = { uTime: { value: 0 }, uAmount: { value: 0 }, uKind: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) } };
  private wingUniforms = { uTime: this.coneUniforms.uTime, uAmount: { value: 0 }, uKind: { value: 1 }, uLight: this.coneUniforms.uLight };
  private accentMat: THREE.MeshStandardMaterial;

  constructor(look: JetLook | number = {}) {
    const o: JetLook = typeof look === "number" ? { accent: look } : look;
    this.aircraft = o.aircraft ?? "fighter";
    // a registry paint (unknown ids fall back to Himal grey) with the player's overrides, or a
    // one-off definition such as the enemy force's
    const custom = typeof o.skin === "object";
    const base: SkinDef = typeof o.skin === "object" ? o.skin : skinDef(o.skin ?? "himal");
    const skin = custom ? base : applyMod(base, o.mod);
    this.skinKey = custom ? `custom:${skin.colors.join(",")}` : paintKey(base.id, o.mod);
    this.skin = skin;
    this.irid = skin.iridescence ?? 0;
    this.sheen = skin.sheen ?? 0;
    const def = AIRCRAFT[this.aircraft], S: AircraftShape = def.shape;
    const g = this.group;
    g.name = "jet";

    const { mat: paint, uniforms: paintU } = paintMaterial(skin, S.nozzleZ - 0.4);
    this.paintU = paintU;
    this.paintMat = paint;
    const dark = new THREE.MeshStandardMaterial({ color: 0x24282d, metalness: 0.55, roughness: 0.45 });
    this.accentMat = new THREE.MeshStandardMaterial({ color: o.accent ?? 0xc8102e, metalness: 0.25, roughness: 0.4 });
    const blue = new THREE.MeshStandardMaterial({ color: skin.rudder ?? 0x003893, metalness: 0.2, roughness: 0.45 });
    this.setLivery(o.accent ?? 0xc8102e);
    // canopy: a dark tinted shell (gold-film on the stealth jet) under a clear lacquer, so the sky
    // and sun slide across it with a strong Fresnel sheen at grazing angles
    const glass = new THREE.MeshPhysicalMaterial({
      color: this.aircraft === "stealth" ? 0x4a3608 : 0x0e1a24, metalness: 0.6, roughness: 0.06,
      clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.88, envMapIntensity: 1.4,
    });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
    const store = new THREE.MeshStandardMaterial({ color: 0xe6e6e2, metalness: 0.3, roughness: 0.4 });
    this.nozzleGlow = new THREE.MeshBasicMaterial({ color: 0x220800 });
    this.disposables.push(paint, dark, this.accentMat, blue, glass, tyre, store, this.nozzleGlow);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = g) => {
      repairNormals(geo);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      parent.add(m);
      return m;
    };
    const both = (geo: THREE.BufferGeometry, mat: THREE.Material, parentR: THREE.Object3D = g, parentL: THREE.Object3D = g) => {
      add(geo, mat, parentR);
      add(mirrorX(geo), mat, parentL);
    };

    // fuselage (lathe around Y, then nose turned to -Z); few facets give the stealth its chines
    const prof = S.body.map(([r, y]) => new THREE.Vector2(r, y));
    let fus: THREE.BufferGeometry = new THREE.LatheGeometry(prof, S.facets, S.facets <= 8 ? Math.PI / S.facets : 0);
    fus.rotateX(-Math.PI / 2);
    fus.scale(1, S.squash, 1);
    if (S.facets <= 8) {
      // flat facets: split the vertices so every face keeps its own normal
      fus = fus.toNonIndexed();
      fus.computeVertexNormals();
    }
    add(fus, paint);
    const noseZ = S.body[S.body.length - 1][1];
    const tipR = S.body[S.body.length - 1][0];
    const nose = new THREE.ConeGeometry(tipR * 0.42, 0.75, S.facets <= 8 ? S.facets : 16);
    nose.rotateX(-Math.PI / 2);
    nose.scale(1, S.squash, 1);
    nose.translate(0, 0, -noseZ - 0.3);
    add(nose, dark);

    // dorsal spine with an accent stripe, intakes
    const maxR = Math.max(...S.body.map(([r]) => r));
    if (!S.props) {
      const spine = new THREE.BoxGeometry(maxR * 0.7, 0.32, Math.abs(noseZ) * 0.95);
      spine.translate(0, maxR * S.squash * 0.72, 1.0);
      add(spine, paint);
    }
    const stripe = new THREE.BoxGeometry(0.16, 0.02, Math.abs(noseZ) * 0.8);
    stripe.translate(0, maxR * S.squash * 0.72 + 0.17, 0.6);
    if (S.props) { stripe.dispose(); this.buildProps(S, add, both, paint, dark, glass); }
    else {
      add(stripe, this.accentMat);
      const I = S.intake;
      const intake = new THREE.BoxGeometry(I.w, I.h, I.len);
      if (this.aircraft === "stealth") { intake.rotateZ(0.35); }
      intake.translate(I.x, I.y, I.z);
      both(intake, paint);
      const lip = new THREE.BoxGeometry(I.w * 0.9, I.h * 0.88, 0.1);
      if (this.aircraft === "stealth") lip.rotateZ(0.35);
      lip.translate(I.x, I.y, I.z - I.len / 2 - 0.05);
      both(lip, dark);
    }

    // canopy
    const can = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    can.scale(0.5, 0.55, S.canopyLen);
    can.translate(0, maxR * S.squash * 0.6, S.canopyZ);
    if (S.props) can.scale(1.25, 0.72, 1);
    add(can, glass);
    const frame = new THREE.TorusGeometry(0.5, 0.035, 6, 16, Math.PI);
    frame.scale(1, 1.1, 1);
    frame.translate(0, maxR * S.squash * 0.6, S.canopyZ + S.canopyLen * 0.25);
    if (S.props) frame.dispose();
    else add(frame, dark);

    // wings, with ailerons hinged along the trailing edge
    const W = S.wing;
    const tip = W.reduce((a, b) => (b[0] > a[0] ? b : a));
    const rootTE = Math.max(...W.map((p) => p[1]));
    const tipX = tip[0];
    const wing = slab(W, 0.12);
    wing.translate(0, S.wingY, 0);
    both(wing, paint);
    const wtip = slab([[tipX - 0.3, tip[1] - 0.3], [tipX + 0.02, tip[1] - 0.3], [tipX + 0.02, tip[1] + 0.6], [tipX - 0.3, tip[1] + 0.6]], 0.14);
    wtip.translate(0, S.wingY, 0);
    both(wtip, this.accentMat);
    const ailX0 = W[0][0] + (tipX - W[0][0]) * 0.45;
    const ail = slab([[ailX0, 0], [tipX - 0.15, 0], [tipX - 0.15, 0.5], [ailX0, 0.5]], 0.08);
    ail.translate(0, S.wingY, 0);
    const aileronZ = this.aircraft === "light" ? tip[1] + 0.4 : rootTE - 0.05;
    this.aileronR.position.set(0, 0, aileronZ);
    this.aileronL.position.set(0, 0, aileronZ);
    both(ail, paint, this.aileronR, this.aileronL);
    g.add(this.aileronL, this.aileronR);

    // underwing missiles (and wingtip rails on the light fighter)
    const missile = (x: number, y: number, z: number) => {
      const body = new THREE.CylinderGeometry(0.1, 0.1, 3, 8).rotateX(Math.PI / 2).translate(x, y, z);
      const nose = new THREE.ConeGeometry(0.1, 0.35, 8).rotateX(-Math.PI / 2).translate(x, y, z - 1.67);
      const fins = new THREE.BoxGeometry(0.5, 0.03, 0.3).translate(x, y, z + 1.3);
      const fins2 = new THREE.BoxGeometry(0.03, 0.5, 0.3).translate(x, y, z + 1.3);
      both(body, store); both(nose, dark); both(fins, store); both(fins2, store);
    };
    if (S.rails) missile(tipX + 0.12, S.wingY, tip[1] + 0.1);
    const mx = W[0][0] + (tipX - W[0][0]) * 0.55;
    if (this.aircraft !== "stealth" && !S.props) missile(mx, S.wingY - 0.35, (W[0][1] + rootTE) / 2 + 0.6);

    // horizontal stabilisers (all-moving) and canards
    if (S.stab) {
      const stab = slab(S.stab, 0.08);
      this.elevR.position.set(S.stabAt[0], S.stabAt[1], S.stabAt[2]);
      this.elevL.position.set(-S.stabAt[0], S.stabAt[1], S.stabAt[2]);
      both(stab, paint, this.elevR, this.elevL);
      g.add(this.elevL, this.elevR);
    }
    if (S.canard) {
      const c = slab(S.canard, 0.06);
      c.translate(S.canardAt[0], S.canardAt[1], S.canardAt[2]);
      both(c, paint);
    }

    // vertical tail(s): fin in the YZ plane, canted outward for twin tails, rudder on the trailing edge
    const finShape = new THREE.Shape(S.fin.map(([z, y]) => new THREE.Vector2(z, y)));
    const finTop = Math.max(...S.fin.map((p) => p[1]));
    const finTE = Math.max(...S.fin.map((p) => p[0]));
    for (let i = 0; i < S.fins; i++) {
      const side = S.fins === 1 ? 0 : i === 0 ? 1 : -1;
      const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: false });
      fin.rotateY(-Math.PI / 2); // shape x -> world z, shape y -> world y
      fin.translate(0.06, 0, 0);
      fin.rotateZ(-side * S.finCant);
      fin.translate(side * S.finX, 0, 0);
      add(fin, paint);
      // accent band near the top of the fin
      const band = new THREE.Shape([new THREE.Vector2(S.fin[1][0], finTop - 0.45), new THREE.Vector2(S.fin[2][0], finTop - 0.45), new THREE.Vector2(S.fin[2][0], finTop), new THREE.Vector2(S.fin[1][0], finTop)]);
      const bandGeo = new THREE.ExtrudeGeometry(band, { depth: 0.14, bevelEnabled: false });
      bandGeo.rotateY(-Math.PI / 2);
      bandGeo.translate(0.07, 0, 0);
      bandGeo.rotateZ(-side * S.finCant);
      bandGeo.translate(side * S.finX, 0, 0);
      add(bandGeo, this.accentMat);
      const rudShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0.32, finTop * 0.68), new THREE.Vector2(0, finTop * 0.68)]);
      const rud = new THREE.ExtrudeGeometry(rudShape, { depth: 0.1, bevelEnabled: false });
      rud.rotateY(-Math.PI / 2);
      rud.translate(0.05, 0, 0);
      const rg = new THREE.Group();
      rg.position.set(side * (S.finX + Math.sin(S.finCant) * finTop * 0.2), 0.7, finTE - 0.3);
      rg.rotation.z = -side * S.finCant;
      add(rud, skin.rudder !== undefined ? blue : paint, rg);
      this.rudders.push(rg);
      g.add(rg);
    }
    if (o.flag !== false) {
      // small Nepal flag (double pennant) on the fin(s)
      const flag = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.95, 0), new THREE.Vector2(0.38, 0.6), new THREE.Vector2(0.85, 0.6), new THREE.Vector2(0, 1.35)]);
      const flagGeo = new THREE.ShapeGeometry(flag);
      const red = new THREE.MeshBasicMaterial({ color: 0xc8102e, side: THREE.DoubleSide });
      const flagBlue = new THREE.MeshBasicMaterial({ color: 0x003893, side: THREE.DoubleSide });
      this.disposables.push(flagGeo, red, flagBlue);
      const zMid = (S.fin[0][0] + finTE) / 2 + 0.3;
      const outs = S.fins === 1 ? [[-1, 0], [1, 0]] : [[1, 1], [-1, -1]];
      for (const [s, which] of outs) {
        const fx = which * S.finX;
        const cant = -which * S.finCant;
        const holder = new THREE.Group();
        holder.position.set(fx, 0, 0);
        holder.rotation.z = cant;
        const border = new THREE.Mesh(flagGeo, flagBlue);
        border.scale.setScalar(0.85);
        border.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
        border.position.set(s * 0.085, 1.0, s > 0 ? zMid + 0.45 : zMid - 0.35);
        const inner = new THREE.Mesh(flagGeo, red);
        inner.scale.setScalar(0.65);
        inner.rotation.copy(border.rotation);
        inner.position.set(s * 0.09, 1.1, s > 0 ? zMid + 0.37 : zMid - 0.27);
        holder.add(border, inner);
        g.add(holder);
      }
    }

    // engine nozzle(s): a dark recessed throat glowing with heat, and an afterburner plume each
    const nozTex = nozzleTexture();
    const nozMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: nozTex, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide });
    this.disposables.push(nozMat);
    this.textures.push(nozTex);
    const nx = S.props ? [] : S.nozzles === 1 ? [0] : [-S.nozzleX, S.nozzleX];
    const mkFlame = (x: number, len: number, r: number, uniforms: Record<string, THREE.IUniform>) => {
      const geo = new THREE.ConeGeometry(r, len, 16, 1, true);
      geo.rotateX(Math.PI / 2); // tip toward +Z (behind the jet)
      geo.translate(0, 0, len / 2); // base at the mesh origin, so scaling stretches it from the nozzle
      const mat = new THREE.ShaderMaterial({
        uniforms, vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      this.disposables.push(geo, mat);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, 0, S.nozzleZ + 0.5);
      m.frustumCulled = false;
      g.add(m);
      return m;
    };
    for (const x of nx) {
      const noz = new THREE.CylinderGeometry(S.nozzleR * 0.92, S.nozzleR, 1.1, S.facets <= 8 ? 8 : 18, 1, true);
      noz.rotateX(Math.PI / 2);
      noz.translate(x, 0, S.nozzleZ);
      add(noz, nozMat);
      const throat = new THREE.CircleGeometry(S.nozzleR * 0.66, 18);
      throat.translate(x, 0, S.nozzleZ - 0.25);
      add(throat, this.nozzleGlow); // faces +Z, toward a chase camera, set back inside the can
      this.flames.push({
        outer: mkFlame(x, 5.5 * (S.nozzleR / 0.62), S.nozzleR * 0.85, this.flameUniforms),
        inner: mkFlame(x, 2.4 * (S.nozzleR / 0.62), S.nozzleR * 0.55, this.innerUniforms),
      });
    }
    this.nozzle.set(0, 0, S.nozzleZ + 0.6);

    // landing gear (struts pivot at the top so they can fold)
    const gh = def.spec.gearHeight;
    const strutLen = Math.max(0.6, gh - 0.8);
    const strutGeo = new THREE.CylinderGeometry(0.07, 0.07, strutLen, 8);
    strutGeo.translate(0, -strutLen / 2, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    wheelGeo.translate(0, -strutLen - 0.05, 0);
    this.disposables.push(strutGeo, wheelGeo);
    const leg = (grp: THREE.Group, x: number, y: number, z: number) => {
      grp.position.set(x, y, z);
      grp.add(new THREE.Mesh(strutGeo, dark), new THREE.Mesh(wheelGeo, tyre));
      g.add(grp);
    };
    const gy = -(gh - strutLen - 0.39);
    leg(this.gearNose, 0, gy, S.canopyZ - 1.0);
    leg(this.gearL, -maxR * 1.35, gy, 1.4);
    leg(this.gearR, maxR * 1.35, gy, 1.4);

    // navigation lights
    this.wingtipR.set(tipX, S.wingY + 0.05, tip[1] + 0.35);
    this.wingtipL.set(-tipX, S.wingY + 0.05, tip[1] + 0.35);
    const lightGeo = new THREE.SphereGeometry(0.09, 8, 6);
    this.disposables.push(lightGeo);
    const nav = (color: number, x: number, y: number, z: number) => {
      const mat = new THREE.MeshBasicMaterial({ color });
      this.navMats.push(mat);
      this.disposables.push(mat);
      const m = new THREE.Mesh(lightGeo, mat);
      m.position.set(x, y, z);
      g.add(m);
    };
    nav(0xff2020, -tipX - 0.08, S.wingY + 0.05, tip[1] + 0.3);
    nav(0x20ff40, tipX + 0.08, S.wingY + 0.05, tip[1] + 0.3);
    nav(0xffffff, 0, finTop + 0.05, finTE - 0.1);

    if (!S.props) this.buildVapor(S, maxR, tipX, rootTE);
    g.traverse((m) => { m.castShadow = false; m.receiveShadow = false; });
  }

  update(s: { aileron: number; elevator: number; rudder: number }, gearT: number, throttle: number, afterburner: boolean, time: number, night: number): void {
    const a = s.aileron * 0.35;
    this.aileronR.rotation.x = a;
    this.aileronL.rotation.x = -a;
    const e = -s.elevator * 0.3;
    this.elevL.rotation.x = e + a * 0.4;
    this.elevR.rotation.x = e - a * 0.4;
    for (const r of this.rudders) r.rotation.y = -s.rudder * 0.35;

    if (this.propDisc) {
      // turning propellers blur into a disc; with the engines at idle the blades can still be seen
      this.blades.forEach((b, i) => { b.rotation.z = time * (i ? -1 : 1) * (9 + throttle * 30); });
      this.propDisc.opacity = 0.1 + throttle * 0.16;
    }

    // gear: nose folds forward, mains fold inward
    const up = 1 - gearT;
    const vis = gearT > 0.02;
    this.gearNose.visible = this.gearL.visible = this.gearR.visible = vis;
    this.gearNose.rotation.x = -up * 1.6;
    this.gearL.rotation.z = -up * 1.6;
    this.gearR.rotation.z = up * 1.6;

    this.flameUniforms.uTime.value = time;
    this.paintU.uTime.value = time;
    const power = afterburner ? 1 : 0;
    this.flameUniforms.uPower.value += (power - this.flameUniforms.uPower.value) * 0.15;
    this.innerUniforms.uPower.value = Math.max(this.flameUniforms.uPower.value, throttle > 0.6 ? (throttle - 0.6) * 0.8 : 0);
    const p = this.flameUniforms.uPower.value;
    // diamonds form when the exhaust is under-expanded: strong in afterburner, faint at full dry power
    this.flameUniforms.uDiamonds.value = p * 0.7;
    this.innerUniforms.uDiamonds.value = Math.max(p, clamp01((throttle - 0.8) / 0.2) * 0.35);
    const ip = this.innerUniforms.uPower.value;
    for (const f of this.flames) {
      f.outer.visible = p > 0.02;
      // plume grows with power and flickers a little, never a fixed cone
      f.outer.scale.set(1 + p * 0.1, 1 + p * 0.1, 0.35 + 0.95 * p + Math.sin(time * 47) * 0.04 + Math.sin(time * 23.7) * 0.03);
      f.inner.visible = ip > 0.02;
      f.inner.scale.set(1, 1, 0.55 + 0.45 * ip + Math.sin(time * 61) * 0.02);
    }
    // engine heat: a dull red glow at cruise, white-orange in afterburner
    const heat = 0.03 + throttle * throttle * 0.14 + p * 0.95;
    this.nozzleGlow.color.setRGB(heat * 1.6, heat * 0.45, heat * 0.12);
    // strobes are brighter at night
    const blink = Math.sin(time * 6) > 0.85 ? 3 : 1;
    const k = 1 + night * 2;
    this.navMats[0].color.setRGB(k, 0.1, 0.1);
    this.navMats[1].color.setRGB(0.1, k, 0.2);
    this.navMats[2].color.setScalar(blink * (0.6 + night));
  }

  /**
   * Material detail for the quality tier (0 low .. 3+ ultra). Changes only how richly the paint is
   * rendered (rivets, thin-film specular, sheen), never which paint it is.
   */
  setDetail(level: number): void {
    this.paintU.uDetail.value = level >= 1 ? 2 : 0;
    const rich = level >= 2;
    this.paintMat.iridescence = rich ? this.irid : 0;
    this.paintMat.sheen = rich ? this.sheen : 0;
  }

  /** Engines with propellers under the wings, and cabin windows. */
  private buildProps(S: AircraftShape, add: (g: THREE.BufferGeometry, m: THREE.Material, p?: THREE.Object3D) => THREE.Mesh, both: (g: THREE.BufferGeometry, m: THREE.Material) => void,
    paint: THREE.Material, dark: THREE.Material, glass: THREE.Material): void {
    const P = S.props!;
    const cowl = new THREE.LatheGeometry([[0, -3.1], [0.2, -3], [0.36, -1.8], [0.4, -0.4], [0.3, -0.12], [0, -0.1]].map(([r, y]) => new THREE.Vector2(r, y)), 14);
    both(cowl.rotateX(-Math.PI / 2).translate(P.x, P.y, P.z), paint);
    both(new THREE.ConeGeometry(0.17, 0.5, 12).rotateX(-Math.PI / 2).translate(P.x, P.y, P.z - 0.2), this.accentMat);
    for (let i = 0; i < 6; i++) both(new THREE.BoxGeometry(0.05, 0.36, 0.42).translate(0.9, 0.28, -2.9 + i * 0.85), glass);
    this.propDisc = new THREE.MeshBasicMaterial({ color: 0x30343a, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false });
    this.disposables.push(this.propDisc);
    for (const s of [1, -1]) {
      const hub = new THREE.Group();
      hub.position.set(s * P.x, P.y, P.z - 0.12);
      for (let i = 0; i < 3; i++) add(new THREE.BoxGeometry(0.13, P.r, 0.03).translate(0, P.r / 2, 0).rotateZ((i * Math.PI * 2) / 3), dark, hub);
      add(new THREE.CircleGeometry(P.r, 28), this.propDisc, hub);
      this.blades.push(hub);
      this.group.add(hub);
    }
  }

  /** Vapour cone and wing condensation meshes (hidden until setVapor gives them an amount). */
  private buildVapor(S: AircraftShape, maxR: number, tipX: number, rootTE: number): void {
    const mk = (geo: THREE.BufferGeometry, uniforms: Record<string, THREE.IUniform>) => {
      const mat = new THREE.ShaderMaterial({
        uniforms, vertexShader: VAPOR_VERT, fragmentShader: VAPOR_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      this.disposables.push(geo, mat);
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      m.renderOrder = 8;
      m.frustumCulled = false;
      this.group.add(m);
      return m;
    };
    // a bell from just behind the canopy flaring out past the wing trailing edge
    const z0 = S.canopyZ + S.canopyLen * 0.4, z1 = rootTE + 0.6;
    const r0 = maxR * 1.25, r1 = tipX * 0.92;
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      pts.push(new THREE.Vector2(r0 + (r1 - r0) * Math.pow(t, 0.7), z0 + (z1 - z0) * t));
    }
    const cone = new THREE.LatheGeometry(pts, 36);
    cone.rotateX(Math.PI / 2); // lathe axis Y -> jet axis Z
    cone.scale(1, S.squash * 0.9 + 0.1, 1);
    // LatheGeometry runs uv.y along the profile: 0 at the apex, 1 at the trailing shock
    this.vaporCone = mk(cone, this.coneUniforms);
    // a thin sheet over each wing, gridded so the shader knows span and chord
    const W = S.wing;
    const x0 = Math.min(...W.map((p) => p[0])) + 0.1, x1 = tipX - 0.2;
    const NS = 10, NC = 6;
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const side of [1, -1]) {
      for (const lift of [0.22, 0.5]) {
        const base = pos.length / 3;
        for (let i = 0; i <= NS; i++) {
          const x = x0 + (x1 - x0) * (i / NS);
          const c = chordAt(W, x) ?? [0, 0];
          for (let j = 0; j <= NC; j++) {
            const z = c[0] + (c[1] - c[0]) * (j / NC) + lift * 0.8;
            pos.push(x * side, S.wingY + lift, z);
            uv.push(i / NS, j / NC);
          }
        }
        for (let i = 0; i < NS; i++) for (let j = 0; j < NC; j++) {
          const a = base + i * (NC + 1) + j, b = a + NC + 1;
          idx.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
    }
    const sheet = new THREE.BufferGeometry();
    sheet.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    sheet.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    sheet.setIndex(idx);
    sheet.computeVertexNormals();
    this.vaporWing = mk(sheet, this.wingUniforms);
  }

  /**
   * Condensation amounts 0..1 from the flight model: `cone` for transonic flight in moist air,
   * `wing` for high-G / high angle-of-attack pulls. `light` tints it with the sun and sky.
   */
  setVapor(cone: number, wing: number, time: number, light: THREE.Color): void {
    this.coneUniforms.uTime.value = time;
    this.coneUniforms.uLight.value.copy(light);
    const cu = this.coneUniforms.uAmount, wu = this.wingUniforms.uAmount;
    cu.value += (cone - cu.value) * (cone > cu.value ? 0.25 : 0.12);
    wu.value += (wing - wu.value) * (wing > wu.value ? 0.3 : 0.1);
    if (this.vaporCone) this.vaporCone.visible = cu.value > 0.01;
    if (this.vaporWing) this.vaporWing.visible = wu.value > 0.01;
  }

  /** Repaints the accent colour (the shared jet takes its owner's colour). */
  setLivery(color: number): void {
    this.accentMat.color.setHex(color);
    // keep the player colour readable on every paint: on mirror/gold finishes, on paint of about
    // the same brightness, and next to glowing accents it turns matte and glows faintly
    const s = this.skin;
    const similar = Math.abs(luminance(color) - luminance(s.colors[0])) < 0.06;
    const boost = s.metalness > 0.8 || similar || !!s.glow;
    this.accentMat.metalness = boost ? 0.05 : 0.25;
    this.accentMat.roughness = boost ? 0.55 : 0.4;
    this.accentMat.emissive.setHex(color).multiplyScalar(boost ? 0.35 : 0);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }
}
