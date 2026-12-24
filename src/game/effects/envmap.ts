import * as THREE from "three";
import type { Environment } from "./environment";

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Sky above, hazy valley ground below, and a hot sun: enough for believable reflections on paint and glass.
const FRAG = /* glsl */ `
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uFogColor;
uniform vec3 uAmbGround;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunDisc;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(clamp(h, 0.0, 1.0), 0.45));
  vec3 ground = mix(uAmbGround * vec3(0.9, 1.05, 0.75), uFogColor, 0.35);
  vec3 c = mix(ground, sky, smoothstep(-0.06, 0.03, h));
  c = mix(c, uFogColor, exp(-abs(h) * 14.0) * 0.6);
  float sd = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(sd, 8.0) * 0.25 + smoothstep(0.996, 0.999, sd) * 40.0 * uSunDisc);
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * Image-based lighting for the standard materials (jets, missiles): a prefiltered environment map
 * of a procedural sky, re-baked only when the light changes enough to notice.
 */
export class EnvProbe {
  private pmrem: THREE.PMREMGenerator;
  private scene = new THREE.Scene();
  private mesh: THREE.Mesh;
  private rt: THREE.WebGLRenderTarget | null = null;
  private lastSun = new THREE.Vector3(0, -2, 0);
  private lastSky = new THREE.Color(-1, -1, -1);
  private lastSunColor = new THREE.Color(-1, -1, -1);

  constructor(renderer: THREE.WebGLRenderer, private env: Environment) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
    const u = env.uniforms;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uSkyZenith: u.uSkyZenith, uSkyHorizon: u.uSkyHorizon, uFogColor: u.uFogColor, uAmbGround: u.uAmbGround, uSunDir: u.uSunDir, uSunColor: u.uSunColor, uSunDisc: u.uSunDisc },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), mat);
    this.scene.add(this.mesh);
  }

  /** Re-bakes if the sky has changed; returns the current environment texture. */
  update(): THREE.Texture | null {
    const u = this.env.uniforms;
    const sun = u.uSunDir.value, sky = u.uSkyHorizon.value, sc = u.uSunColor.value;
    const moved = this.lastSun.angleTo(sun) > 0.03;
    const recolored = Math.abs(sky.r - this.lastSky.r) + Math.abs(sky.g - this.lastSky.g) + Math.abs(sky.b - this.lastSky.b) > 0.03
      || Math.abs(sc.r - this.lastSunColor.r) + Math.abs(sc.g - this.lastSunColor.g) + Math.abs(sc.b - this.lastSunColor.b) > 0.08;
    if (this.rt && !moved && !recolored) return this.rt.texture;
    this.lastSun.copy(sun);
    this.lastSky.copy(sky);
    this.lastSunColor.copy(sc);
    const next = this.pmrem.fromScene(this.scene, 0, 0.1, 100);
    this.rt?.dispose();
    this.rt = next;
    return next.texture;
  }

  dispose(): void {
    this.rt?.dispose();
    this.pmrem.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
