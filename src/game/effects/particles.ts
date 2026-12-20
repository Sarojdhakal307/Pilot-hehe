import * as THREE from "three";
import type { Environment } from "./environment";
import { FOG_GLSL } from "./shaderlib";
import { rng } from "../core/math";

const EXP_VERT = /* glsl */ `
attribute vec3 aVel;
attribute vec3 aInfo; // life, size, kind (0 fire, 1 smoke, 2 debris)
uniform vec3 uOrigin;
uniform float uAge;
varying vec2 vUv;
varying float vT;
varying float vKind;
varying vec3 vWorld;
void main() {
  float life = aInfo.x;
  float t = clamp(uAge / life, 0.0, 1.0);
  float age = min(uAge, life);
  vec3 drag = aVel * (1.0 - exp(-age * 1.6)) / 1.6;
  vec3 center = uOrigin + drag + vec3(0.0, aInfo.z > 1.5 ? -4.9 * age * age : (aInfo.z > 0.5 ? 6.0 * age : 2.0 * age), 0.0);
  float size = aInfo.y * (aInfo.z > 0.5 && aInfo.z < 1.5 ? (0.6 + t * 2.4) : (1.0 - t * 0.5));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = center + (right * position.x + up * position.y) * size * step(uAge, life) * step(0.0, uAge);
  vUv = uv; vT = t; vKind = aInfo.z; vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
const EXP_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uAmbSky;
varying vec2 vUv;
varying float vT;
varying float vKind;
varying vec3 vWorld;
${FOG_GLSL}
void main() {
  float m = texture2D(uMap, vUv).a;
  vec3 c; float a;
  if (vKind < 0.5) { // fire: white-yellow to deep red, emissive
    c = mix(vec3(4.0, 3.0, 1.6), vec3(1.6, 0.25, 0.05), vT) ;
    a = m * (1.0 - vT) * 1.4;
  } else if (vKind < 1.5) { // smoke
    c = vec3(0.09, 0.085, 0.08) * (uAmbSky + uSunColor * 0.3) + vec3(0.6, 0.2, 0.05) * (1.0 - smoothstep(0.0, 0.25, vT));
    a = m * (1.0 - vT) * 0.8;
  } else { // glowing debris
    c = vec3(3.0, 1.2, 0.3) * (1.0 - vT);
    a = step(0.3, m) * (1.0 - vT);
  }
  if (a < 0.01) discard;
  gl_FragColor = vec4(applyFog(c, vWorld), min(a, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Fireball + smoke + debris, fully animated on the GPU from a single trigger. */
export class Explosion {
  readonly mesh: THREE.Mesh;
  private uniforms: { uOrigin: { value: THREE.Vector3 }; uAge: { value: number } } & Record<string, THREE.IUniform>;
  private geo: THREE.InstancedBufferGeometry;
  constructor(env: Environment, puff: THREE.Texture, count = 260) {
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute("position", base.getAttribute("position"));
    this.geo.setAttribute("uv", base.getAttribute("uv"));
    const vel = new Float32Array(count * 3), info = new Float32Array(count * 3);
    const r = rng(5);
    for (let i = 0; i < count; i++) {
      const kind = i < count * 0.4 ? 0 : i < count * 0.8 ? 1 : 2;
      const th = r() * Math.PI * 2, ph = Math.acos(r() * 1.6 - 0.6);
      const sp = kind === 2 ? 40 + r() * 60 : kind === 0 ? 15 + r() * 35 : 8 + r() * 20;
      vel[i * 3] = Math.sin(ph) * Math.cos(th) * sp;
      vel[i * 3 + 1] = Math.cos(ph) * sp + (kind === 2 ? 20 : 5);
      vel[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * sp;
      info[i * 3] = kind === 0 ? 1.2 + r() * 1.3 : kind === 1 ? 4 + r() * 4 : 2 + r() * 1.5;
      info[i * 3 + 1] = kind === 0 ? 14 + r() * 18 : kind === 1 ? 18 + r() * 22 : 1.5 + r();
      info[i * 3 + 2] = kind;
    }
    this.geo.setAttribute("aVel", new THREE.InstancedBufferAttribute(vel, 3));
    this.geo.setAttribute("aInfo", new THREE.InstancedBufferAttribute(info, 3));
    this.geo.instanceCount = count;
    this.uniforms = { ...env.uniforms, uMap: { value: puff }, uOrigin: { value: new THREE.Vector3() }, uAge: { value: 99 } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: EXP_VERT, fragmentShader: EXP_FRAG, transparent: true, depthWrite: false });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 8;
  }
  trigger(at: THREE.Vector3): void {
    this.uniforms.uOrigin.value.copy(at);
    this.uniforms.uAge.value = 0;
    this.mesh.visible = true;
  }
  update(dt: number): void {
    if (!this.mesh.visible) return;
    this.uniforms.uAge.value += dt;
    if (this.uniforms.uAge.value > 9) this.mesh.visible = false;
  }
  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const SNOW_VERT = /* glsl */ `
uniform float uTime;
uniform float uBox;
uniform float uPx;
varying float vA;
void main() {
  vec3 p = position;
  p.y -= uTime * 7.0;
  p.x += sin(uTime * 0.7 + position.z) * 6.0;
  vec3 rel = mod(p - cameraPosition + uBox * 0.5, uBox) - uBox * 0.5;
  vec3 wp = cameraPosition + rel;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(uPx * 2.2 / -mv.z, 1.0, 6.0);
  vA = 1.0 - smoothstep(uBox * 0.3, uBox * 0.5, length(rel));
}
`;
const SNOW_FRAG = /* glsl */ `
uniform float uAmount;
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.1, length(c)) * vA * uAmount;
  if (a < 0.02) discard;
  gl_FragColor = vec4(vec3(0.95), a * 0.85);
}
`;

/** Falling snow around the camera (Snowy theme). */
export class Snowfall {
  readonly points: THREE.Points;
  private uniforms: Record<string, THREE.IUniform>;
  constructor(env: Environment, count = 2500) {
    const pos = new Float32Array(count * 3);
    const r = rng(11);
    const box = 300;
    for (let i = 0; i < pos.length; i++) pos[i] = r() * box;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.uniforms = { uTime: env.uniforms.uTime, uBox: { value: box }, uPx: { value: 500 }, uAmount: { value: 0 } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, transparent: true, depthWrite: false });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 9;
  }
  set(amount: number, viewportHeight: number): void {
    this.uniforms.uAmount.value = amount;
    this.uniforms.uPx.value = viewportHeight;
    this.points.visible = amount > 0.01;
  }
  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}

const LINES_VERT = /* glsl */ `
attribute vec4 aLine; // angle, radius, phase, length
uniform float uTime;
uniform float uSpeed;
varying float vA;
varying float vAlong;
void main() {
  float L = 260.0;
  float z = -L + mod(aLine.z * L + uTime * uSpeed, L);
  float a = aLine.x;
  vec2 dir = vec2(cos(a), sin(a));
  vec2 side = vec2(-dir.y, dir.x);
  vec3 p = vec3(dir * aLine.y + side * position.x * 0.06, z - position.y * aLine.w);
  vAlong = position.y;
  vA = smoothstep(-L, -L * 0.7, z) * (1.0 - smoothstep(-25.0, 0.0, z));
  gl_Position = projectionMatrix * vec4(p, 1.0);
}
`;
const LINES_FRAG = /* glsl */ `
uniform float uIntensity;
varying float vA;
varying float vAlong;
void main() {
  float a = vA * uIntensity * (1.0 - vAlong) * 0.5;
  gl_FragColor = vec4(vec3(1.0), a);
}
`;

/** Streaks rushing past the camera at high speed (camera-space, no CPU per frame). */
export class SpeedLines {
  readonly mesh: THREE.Mesh;
  private uniforms: Record<string, THREE.IUniform>;
  constructor(env: Environment, count = 90) {
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute("position", base.getAttribute("position"));
    const data = new Float32Array(count * 4);
    const r = rng(3);
    for (let i = 0; i < count; i++) {
      data[i * 4] = r() * Math.PI * 2;
      data[i * 4 + 1] = 6 + r() * 26;
      data[i * 4 + 2] = r();
      data[i * 4 + 3] = 10 + r() * 30;
    }
    geo.setAttribute("aLine", new THREE.InstancedBufferAttribute(data, 4));
    geo.instanceCount = count;
    this.uniforms = { uTime: env.uniforms.uTime, uSpeed: { value: 0 }, uIntensity: { value: 0 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: LINES_VERT, fragmentShader: LINES_FRAG,
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
  }
  set(speedMs: number, intensity: number): void {
    this.uniforms.uSpeed.value = speedMs * 0.9;
    this.uniforms.uIntensity.value = intensity;
    this.mesh.visible = intensity > 0.01;
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
