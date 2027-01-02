import * as THREE from "three";
import { FOG_GLSL, HASH_GLSL, TOWN_GLSL } from "../effects/shaderlib";
import type { Environment } from "../effects/environment";
import type { Buildings } from "./features";

const VERT = /* glsl */ `
attribute vec4 aAt;   // x, y, z from the tile's corner, angle
attribute vec4 aSize; // width, depth, height, colour
uniform float uCurve;
uniform float uRange;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vWall;   // metres along the wall, metres up, 1 on the roof
varying float vSide;  // which of the four walls
varying vec4 vPlan;   // metres from the middle, half the width and depth
varying vec2 vKind;   // colour number, building height
void main() {
  float c = cos(aAt.w), s = sin(aAt.w);
  vec3 base = (modelMatrix * vec4(aAt.xyz, 1.0)).xyz;
  float far = distance(base.xz, cameraPosition.xz);
  // sinks into the ground near the edge of the drawn range instead of popping
  float grow = 1.0 - smoothstep(uRange * 0.78, uRange, far);
  float h = aSize.z * grow, y = position.y > 0.5 ? h : -6.0;
  vec2 p = position.xz * aSize.xy;
  vec3 local = aAt.xyz + vec3(p.x * c - p.y * s, y, p.x * s + p.y * c);
  vNormal = vec3(normal.x * c - normal.z * s, normal.y, normal.x * s + normal.z * c);
  vWorld = (modelMatrix * vec4(local, 1.0)).xyz;
  vWall = vec3(abs(normal.x) > 0.5 ? p.y : p.x, y, normal.y);
  vSide = normal.x * 1.0 + normal.z * 2.0;
  vPlan = vec4(p, aSize.xy * 0.5);
  vKind = vec2(aSize.w, aSize.z);
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(local, 1.0) - viewMatrix * vec4(0.0, far * far * uCurve, 0.0, 0.0));
}
`;
const FRAG = /* glsl */ `
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform float uNight;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vWall;
varying float vSide;  // which of the four walls
varying vec4 vPlan;
varying vec2 vKind;
${FOG_GLSL}
${HASH_GLSL}
${TOWN_GLSL}
void main() {
  float k = vKind.x, dist = length(vWorld - cameraPosition);
  float lit = 0.0, glass = 0.0;
  vec3 col;
  if (vWall.z > 0.5) {
    col = roofColor(k);
    float near = (1.0 - smoothstep(500.0, 1300.0, dist)) * step(fract(k * 7.31), 0.72) * step(2.0, min(vPlan.z, vPlan.w));
    if (near > 0.0) {
      // flat roofs have a parapet round the edge, a stair head, and a water tank
      vec2 inset = vPlan.zw - abs(vPlan.xy);
      float edge = min(inset.x, inset.y);
      vec3 d = col * (0.9 + 0.2 * hash12(floor(vPlan.xy / 1.6) + k * 57.0));
      d = mix(d, col * 0.6, 1.0 - step(0.8, edge));
      d = mix(d, col * 1.3, 1.0 - step(0.35, edge));
      vec2 stair = abs(vPlan.xy - vPlan.zw * vec2(k < 0.5 ? 0.45 : -0.45, fract(k * 5.0) < 0.5 ? 0.45 : -0.45));
      d = mix(d, col * (fract(k * 43.0) < 0.5 ? 1.22 : 0.74), step(max(stair.x, stair.y), 1.5) * step(3.2, min(vPlan.z, vPlan.w)));
      vec2 tank = vPlan.xy - vPlan.zw * vec2(fract(k * 11.0) - 0.5, 0.5 - fract(k * 17.0));
      d = mix(d, vec3(0.07), 1.0 - step(0.6, length(tank)));
      col = mix(col, d, near);
    }
  } else {
    col = wallColor(k);
    float near = 1.0 - smoothstep(600.0, 1500.0, dist);
    // houses are built to stand wall to wall: some sides are bare brick without windows
    float blank = step(0.68, hash12(vec2(floor(vSide + 0.5) * 7.0 + 3.0, k * 97.0))) * step(vKind.y, 17.0);
    col = mix(col, k < 0.6 ? vec3(0.36, 0.265, 0.225) : vec3(0.345, 0.325, 0.3), blank * 0.8);
    if (near > 0.0) {
      // rows of windows, one per 3 m floor, and the edge of each floor slab
      float wide = mix(2.1, 3.3, fract(k * 19.0)), gap = mix(0.2, 0.32, fract(k * 37.0));
      vec2 cell = vec2(vWall.x / wide + 0.5, vWall.y / 3.0), f = fract(cell);
      float id = hash12(floor(cell) + k * 91.0);
      float w = step(gap, f.x) * step(f.x, 1.0 - gap) * step(0.3, f.y) * step(f.y, 0.8) * step(0.0, vWall.y) * step(vWall.y, vKind.y - 0.5) * (1.0 - blank) * step(0.1, id);
      col *= 1.0 + 0.18 * step(f.y, 0.07) * step(1.0, vWall.y) * near * (1.0 - blank);
      glass = w * near;
      col = mix(col, mix(vec3(0.09, 0.1, 0.115), vec3(0.2, 0.19, 0.17), step(0.75, id)), glass * 0.9);
      lit = glass * step(0.55, id);
    }
    // windows too small to draw: the lit ones together
    lit += (1.0 - near) * (1.0 - blank) * step(0.35, fract(k * 17.3)) * 0.12;
    // dust and damp toward the street
    col *= mix(0.72, 1.0, smoothstep(0.0, 5.0, vWall.y));
  }
  col = pow(col, vec3(1.4)) * 1.12;
  vec3 N = normalize(vNormal);
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * mix(0.65, 1.0, clamp(vWall.y / 6.0, 0.0, 1.0));
  vec3 c = col * (uSunColor * max(dot(N, uSunDir), 0.0) + amb);
  c += glass * uAmbSky * 0.12; // the sky in the panes
  c += vec3(1.0, 0.66, 0.32) * uNight * (lit * 1.3 + 0.05 * (1.0 - step(0.5, vWall.z)));
  gl_FragColor = vec4(applyFog(c, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Draws the streamed world's buildings: one instanced box mesh per tile, the biggest buildings first. */
export class BuildingLook {
  readonly material: THREE.ShaderMaterial;
  private readonly range = { value: 1 };
  private readonly box: THREE.BufferGeometry;
  constructor(env: Environment, curve: number) {
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...env.uniforms, uCurve: { value: curve }, uRange: this.range }, vertexShader: VERT, fragmentShader: FRAG,
    });
    // a unit box standing on y = 0, without its floor
    const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), idx = Array.from(g.index!.array);
    idx.splice(18, 6);
    g.setIndex(idx);
    this.box = g;
  }
  setRange(metres: number): void {
    this.range.value = Math.max(1, metres);
  }
  make(b: Buildings, size: number): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(this.box.index);
    g.setAttribute("position", this.box.getAttribute("position"));
    g.setAttribute("normal", this.box.getAttribute("normal"));
    g.setAttribute("aAt", new THREE.InstancedBufferAttribute(b.at, 4));
    g.setAttribute("aSize", new THREE.InstancedBufferAttribute(b.size, 4));
    g.instanceCount = 0;
    let lo = Infinity, hi = -Infinity;
    for (let i = 1; i < b.at.length; i += 4) { lo = Math.min(lo, b.at[i]); hi = Math.max(hi, b.at[i] + b.size[i + 1]); }
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(size / 2, (lo + hi) / 2, size / 2), Math.hypot(size * 0.72, (hi - lo) / 2 + 60));
    const m = new THREE.Mesh(g, this.material);
    m.matrixAutoUpdate = false;
    m.visible = false;
    return m;
  }
  /** Frees a tile's buffers but keeps the shared box. */
  free(m: THREE.Mesh): void {
    const g = m.geometry;
    g.deleteAttribute("position");
    g.deleteAttribute("normal");
    g.setIndex(null);
    g.dispose();
  }
  dispose(): void {
    this.box.dispose();
    this.material.dispose();
  }
}
