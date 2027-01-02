import * as THREE from "three";
import type { Environment } from "./environment";
import { FOG_GLSL } from "./shaderlib";
import { rng, smoothstep, valueNoise } from "../core/math";

/** A soft cumulus puff drawn on a canvas once at start-up. */
export function createPuffTexture(): THREE.Texture {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const r = rng(7);
  for (let i = 0; i < 22; i++) {
    const x = size * (0.25 + r() * 0.5), y = size * (0.3 + r() * 0.45), rad = size * (0.12 + r() * 0.2);
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, "rgba(255,255,255,0.55)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/**
 * Two cumulus puffs side by side, for the real world's clouds: billowing tops, a flat base. Red and green hold
 * which way the surface faces (so the sun can light it), blue how thick it is, alpha how dense.
 */
export function createCumulusTexture(): THREE.Texture {
  const S = 192, W = S * 2, data = new Uint8Array(W * S * 4), high = new Float32Array(W * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < W; x++) {
    const u = ((x % S) + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1, k = x < S ? 0 : 40;
    // rounded lumps at a few sizes
    let lumps = 0;
    for (let o = 0, f = 2.6, amp = 0.5; o < 5; o++, f *= 2.07, amp *= 0.44) lumps += (1 - Math.abs(valueNoise(u * f + k + o * 9.1, v * f - k))) * amp;
    const low = v < -0.3 ? (-0.3 - v) * 1.9 : 0;
    high[y * W + x] = Math.max(0, 1 - Math.hypot(u, v * 1.05) * 1.12 - low + (lumps - 0.56) * 0.8);
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < W; x++) {
    const side = x < S ? 0 : S, at = (px: number, py: number) => high[Math.min(S - 1, Math.max(0, py)) * W + Math.min(side + S - 1, Math.max(side, px))];
    const h = at(x, y), i = (y * W + x) * 4, nx = (at(x - 3, y) - at(x + 3, y)) * 6, ny = (at(x, y - 3) - at(x, y + 3)) * 6, l = Math.hypot(nx, ny, 1);
    const rim = Math.max(Math.abs(((x % S) + 0.5) / S * 2 - 1), Math.abs((y + 0.5) / S * 2 - 1));
    data[i] = (nx / l * 0.5 + 0.5) * 255;
    data[i + 1] = (ny / l * 0.5 + 0.5) * 255;
    data[i + 2] = Math.min(1, h * 1.5) * 255;
    data[i + 3] = smoothstep(0.02, 0.5, h) * (1 - smoothstep(0.86, 0.99, rim)) * 255;
  }
  const tex = new THREE.DataTexture(data, W, S, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const CLOUD_VERT = /* glsl */ `
attribute vec3 aOffset;
attribute vec2 aScale;
attribute float aSeed;
uniform float uTile;
uniform float uCoverage;
uniform float uBase;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vWorld;
varying float vSeed;
#ifdef CUMULUS
uniform vec3 uSunDir;
varying vec3 vLight;
varying vec3 vPuff;
#endif
void main() {
  vec2 rel = mod(aOffset.xz - cameraPosition.xz + uTile * 0.5, uTile) - uTile * 0.5;
  vec3 center = vec3(cameraPosition.x + rel.x, aOffset.y + uBase, cameraPosition.z + rel.y);
  float vis = step(aSeed, uCoverage);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = center + (right * position.x * aScale.x + up * position.y * aScale.y) * vis;
  float edge = 1.0 - smoothstep(0.36, 0.5, max(abs(rel.x), abs(rel.y)) / uTile);
  float dist = distance(cameraPosition, center);
  vAlpha = vis * edge * smoothstep(40.0, 600.0, dist);
  vUv = uv;
  vWorld = wp;
  vSeed = aSeed;
#ifdef CUMULUS
  vLight = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
  float r = fract(aScale.x * 0.137 + aOffset.x * 0.071);
  vPuff = vec3(step(0.5, r), step(0.5, fract(r * 2.0)), clamp(aOffset.y / 900.0, 0.0, 1.0));
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uCloudColor;
uniform vec3 uAmbSky;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vWorld;
varying float vSeed;
${FOG_GLSL}
#ifdef CUMULUS
varying vec3 vLight; // the sun as the puff sees it: right, up, toward the camera
varying vec3 vPuff;  // which picture, mirrored or not, height within the whole cloud
void main() {
  vec4 t = texture2D(uMap, vec2((vPuff.x + mix(vUv.x, 1.0 - vUv.x, vPuff.y)) * 0.5, vUv.y));
  float a = t.a * vAlpha;
  if (a < 0.01) discard;
  vec3 n = vec3(t.xy * 2.0 - 1.0, 0.0);
  n.x *= 1.0 - 2.0 * vPuff.y;
  n.z = sqrt(max(0.0, 1.0 - dot(n.xy, n.xy)));
  float toward = pow(max(dot(normalize(vWorld - cameraPosition), uSunDir), 0.0), 6.0);
  float up = clamp(vPuff.z + (vUv.y - 0.5) * 0.45, 0.0, 1.0);
  // light soaks in: soft on the shaded side, darker toward the flat base
  float lit = smoothstep(-1.5, 0.95, dot(n, vLight)) * mix(0.35, 1.0, smoothstep(0.0, 0.55, up));
  vec3 c = uCloudColor * (uSunColor * 0.52 * lit + uAmbSky * mix(0.75, 1.0, up)) + uSunColor * toward * (1.0 - t.b) * 0.5;
  gl_FragColor = vec4(applyFog(c, vWorld), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
#else
void main() {
  float dens = texture2D(uMap, vUv).a;
  float a = dens * vAlpha;
  if (a < 0.01) discard;
  vec3 V = normalize(vWorld - cameraPosition);
  float toward = pow(max(dot(V, uSunDir), 0.0), 4.0);
  // thick, low parts are self-shadowed; thin edges glow when the sun is behind (silver lining)
  float thick = smoothstep(0.15, 0.55, dens);
  float lit = mix(0.62, 1.0, vUv.y) * (0.65 + 0.35 * max(uSunDir.y, 0.0)) * mix(1.0, 0.72, thick * (1.0 - vUv.y) * (0.6 + 0.4 * vSeed));
  vec3 c = uCloudColor * (uSunColor * 0.32 * lit + uAmbSky * mix(0.8, 0.66, thick)) + uSunColor * toward * (0.25 + 0.55 * (1.0 - thick));
  c = applyFog(c, vWorld);
  gl_FragColor = vec4(c, a * 0.9);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
#endif
`;

/**
 * An endless field of billboard cloud puffs. Instances live in a tile that wraps around the
 * camera entirely in the vertex shader, so the CPU never touches them after start-up.
 */
export class Clouds {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;
  private geo: THREE.InstancedBufferGeometry;
  private maxCount: number;
  // CPU copies of the instance layout, so the camera can tell when it is inside a cloud
  private offsets!: Float32Array;
  private scales!: Float32Array;
  private seeds!: Float32Array;
  private tile = 70000;

  /** cumulus: heaped clouds lit by the sun, drawn from createCumulusTexture (the real world). */
  constructor(env: Environment, puff: THREE.Texture, maxCount = 720, cumulus = false) {
    this.maxCount = maxCount;
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute("position", base.getAttribute("position"));
    this.geo.setAttribute("uv", base.getAttribute("uv"));
    const offsets = new Float32Array(maxCount * 3), scales = new Float32Array(maxCount * 2), seeds = new Float32Array(maxCount);
    const r = rng(42);
    const tile = 70000;
    let i = 0;
    while (cumulus && i < maxCount) {
      // one cloud: big puffs heaped in the middle, small ones round the rim, all standing on one flat base
      const cx = r() * tile, cz = r() * tile, lift = r() * 350, seed = r(), wide = 500 + r() * r() * 1900, n = 9 + Math.floor(r() * 5 + wide / 260);
      for (let k = 0; k < n && i < maxCount; k++, i++) {
        const a = r() * 6.2832, d = Math.sqrt(r()), s = (wide * 0.35 + 380) * (1.25 - d * 0.75) * (0.75 + r() * 0.5);
        offsets[i * 3] = cx + Math.cos(a) * d * wide;
        offsets[i * 3 + 1] = lift + s * 0.3 + (1 - d) * r() * wide * 0.35;
        offsets[i * 3 + 2] = cz + Math.sin(a) * d * wide * 0.8;
        scales[i * 2] = s * 1.3;
        scales[i * 2 + 1] = s;
        seeds[i] = seed;
      }
    }
    while (i < maxCount) {
      const cx = r() * tile, cz = r() * tile, cy = r() * 2200, clusterSeed = r();
      const n = 5 + Math.floor(r() * 6);
      for (let k = 0; k < n && i < maxCount; k++, i++) {
        offsets[i * 3] = cx + (r() - 0.5) * 1800;
        offsets[i * 3 + 1] = cy + (r() - 0.3) * 450;
        offsets[i * 3 + 2] = cz + (r() - 0.5) * 1800;
        const s = 900 + r() * 1300;
        scales[i * 2] = s * (1.2 + r() * 0.6);
        scales[i * 2 + 1] = s * 0.7;
        seeds[i] = clusterSeed;
      }
    }
    this.offsets = offsets; this.scales = scales; this.seeds = seeds; this.tile = tile;
    this.geo.setAttribute("aOffset", new THREE.InstancedBufferAttribute(offsets, 3));
    this.geo.setAttribute("aScale", new THREE.InstancedBufferAttribute(scales, 2));
    this.geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 1));
    this.geo.instanceCount = maxCount;
    this.uniforms = { ...env.uniforms, uMap: { value: puff }, uTile: { value: tile }, uCoverage: { value: 0.5 }, uBase: { value: 4500 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
      transparent: true, depthWrite: false, defines: cumulus ? { CUMULUS: 1 } : {},
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.name = "clouds";
  }

  /** Coverage 0..1 hides whole clusters; count scales with quality. */
  set(coverage: number, base: number, density: number): void {
    this.uniforms.uCoverage.value = coverage;
    this.uniforms.uBase.value = base;
    this.geo.instanceCount = Math.max(0, Math.floor(this.maxCount * density));
    this.mesh.visible = this.geo.instanceCount > 0 && coverage > 0.01;
  }

  /**
   * How deep the point is inside the visible cloud puffs, 0 (clear air) to 1 (the dense core).
   * Mirrors the vertex shader's wrap-around placement; each puff is treated as an ellipsoid a
   * little smaller than its billboard.
   */
  immersion(p: THREE.Vector3): number {
    if (!this.mesh.visible) return 0;
    const cov = this.uniforms.uCoverage.value as number, base = this.uniforms.uBase.value as number;
    const n = this.geo.instanceCount, T = this.tile, O = this.offsets, S = this.scales;
    let best = 0;
    for (let i = 0; i < n; i++) {
      if (this.seeds[i] > cov) continue;
      const cy = O[i * 3 + 1] + base;
      const ry = S[i * 2 + 1] * 0.32;
      const dy = (p.y - cy) / ry;
      if (dy > 1 || dy < -1) continue;
      const rx = ((O[i * 3] - p.x + T * 0.5) % T + T) % T - T * 0.5;
      const rz = ((O[i * 3 + 2] - p.z + T * 0.5) % T + T) % T - T * 0.5;
      const rh = S[i * 2] * 0.3;
      const d2 = (rx * rx + rz * rz) / (rh * rh) + dy * dy;
      if (d2 < 1) best = Math.max(best, 1 - Math.sqrt(d2));
    }
    return Math.min(1, best * 1.8);
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const PLUME_VERT = /* glsl */ `
attribute vec3 aPeak;
attribute float aSeed;
uniform float uTime;
uniform vec3 uWind;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vWorld;
void main() {
  float age = fract(uTime * 0.045 + aSeed * 7.31);
  vec3 jitter = vec3(fract(aSeed * 13.7) - 0.5, fract(aSeed * 29.3) * 0.6, fract(aSeed * 51.1) - 0.5) * 260.0;
  vec3 center = aPeak + uWind * age * 2600.0 + vec3(0.0, age * 260.0 - 60.0, 0.0) + jitter * (0.3 + age);
  float size = mix(90.0, 680.0, age);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = center + (right * position.x + up * position.y) * size;
  float dist = distance(cameraPosition, center);
  vAlpha = sin(age * 3.14159) * 0.42 * (1.0 - smoothstep(45000.0, 60000.0, dist));
  vUv = uv;
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const PLUME_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uAmbSky;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vWorld;
${FOG_GLSL}
void main() {
  float a = texture2D(uMap, vUv).a * vAlpha;
  if (a < 0.01) discard;
  vec3 c = vec3(0.96, 0.97, 1.0) * (uSunColor * 0.35 + uAmbSky * 0.8);
  gl_FragColor = vec4(applyFog(c, vWorld), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Wind-blown snow plumes streaming off the summits of the highest peaks. */
export class SnowPlumes {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  constructor(env: Environment, puff: THREE.Texture, peaks: THREE.Vector3[], perPeak = 26) {
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute("position", base.getAttribute("position"));
    this.geo.setAttribute("uv", base.getAttribute("uv"));
    const n = peaks.length * perPeak;
    const pk = new Float32Array(n * 3), seed = new Float32Array(n);
    const r = rng(99);
    peaks.forEach((p, i) => {
      for (let k = 0; k < perPeak; k++) {
        const j = i * perPeak + k;
        pk[j * 3] = p.x; pk[j * 3 + 1] = p.y; pk[j * 3 + 2] = p.z;
        seed[j] = r();
      }
    });
    this.geo.setAttribute("aPeak", new THREE.InstancedBufferAttribute(pk, 3));
    this.geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 1));
    this.geo.instanceCount = n;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...env.uniforms, uMap: { value: puff }, uWind: { value: new THREE.Vector3(0.93, 0.05, 0.36).normalize() } },
      vertexShader: PLUME_VERT, fragmentShader: PLUME_FRAG, transparent: true, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.name = "plumes";
  }
  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
