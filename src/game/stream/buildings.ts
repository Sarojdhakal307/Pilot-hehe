import * as THREE from "three";
import { FOG_GLSL, HASH_GLSL } from "../effects/shaderlib";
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
varying vec2 vKind;
${FOG_GLSL}
${HASH_GLSL}
void main() {
  float k = vKind.x, dist = length(vWorld - cameraPosition);
  // brick, cream, white, ochre and bare concrete; roofs are concrete, blue or rust sheet metal
  vec3 wall = k < 0.3 ? vec3(0.42, 0.22, 0.15) : k < 0.5 ? vec3(0.66, 0.58, 0.44) : k < 0.68 ? vec3(0.72, 0.71, 0.67) : k < 0.8 ? vec3(0.62, 0.43, 0.26) : vec3(0.44, 0.43, 0.41);
  float k2 = fract(k * 7.31);
  vec3 roof = k2 < 0.62 ? vec3(0.42, 0.41, 0.39) : k2 < 0.78 ? vec3(0.16, 0.27, 0.42) : k2 < 0.9 ? vec3(0.42, 0.2, 0.13) : vec3(0.55, 0.54, 0.52);
  vec3 col = mix(wall, roof, step(0.5, vWall.z));
  float lit = 0.0;
  if (vWall.z < 0.5 && dist < 1600.0) {
    // rows of windows, one per 3.1 m floor
    vec2 cell = vec2(vWall.x / 2.6, vWall.y / 3.1), f = fract(cell);
    float w = step(0.28, f.x) * step(f.x, 0.72) * step(0.3, f.y) * step(f.y, 0.78) * step(0.0, vWall.y) * (1.0 - smoothstep(700.0, 1600.0, dist));
    col = mix(col, vec3(0.07, 0.09, 0.11), w * 0.8);
    lit = w * step(0.55, hash12(floor(cell) + k * 91.0));
  }
  col = pow(col, vec3(1.4)) * 1.12;
  vec3 N = normalize(vNormal);
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * mix(0.65, 1.0, clamp(vWall.y / 6.0, 0.0, 1.0));
  vec3 c = col * (uSunColor * max(dot(N, uSunDir), 0.0) + amb);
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
