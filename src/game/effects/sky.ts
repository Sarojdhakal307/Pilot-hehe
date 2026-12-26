import * as THREE from "three";
import type { Environment } from "./environment";

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at the far plane
}
`;

const FRAG = /* glsl */ `
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uStars;
uniform float uNight;
uniform float uSunDisc;
uniform float uTime;
uniform float uInCloud;
varying vec3 vDir;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec3 d = normalize(vDir);
  // thinner air with height: the zenith deepens toward indigo and the horizon glow tightens
  // and sinks (the horizon dips below eye level from altitude)
  float alt = clamp(cameraPosition.y / 15000.0, 0.0, 1.0);
  float dip = alt * 0.05;
  float h = d.y + dip;
  vec3 zen = mix(uSkyZenith, uSkyZenith * vec3(0.42, 0.52, 0.82), alt * (1.0 - uNight));
  vec3 sky = mix(uSkyHorizon, zen, pow(clamp(h, 0.0, 1.0), mix(0.42, 0.7, alt)));
  sky = mix(sky, uFogColor, smoothstep(0.04, -0.12, h));
  float cosT = dot(d, uSunDir);
  float sd = max(cosT, 0.0);
  // Rayleigh brightening across the sky (1 + cos^2) and Mie forward scattering (Henyey-Greenstein,
  // g = 0.76) around the sun, both strongest through the thick air near the horizon
  float horizonAir = 0.45 + 0.55 * (1.0 - clamp(h, 0.0, 1.0));
  float g = 0.76;
  float hg = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * cosT, 1.5));
  sky *= 1.0 + 0.06 * cosT * cosT * horizonAir * (1.0 - uNight);
  sky += uSunColor * (hg * 0.085 * horizonAir + pow(sd, 48.0) * 0.2) * (0.25 + 0.75 * uSunDisc);
  // sun disc (bloom picks up the >1 values)
  sky += uSunColor * smoothstep(0.99955, 0.9998, sd) * 9.0 * uSunDisc;
  // moon
  float moon = smoothstep(0.99965, 0.99982, sd) * uNight;
  sky = mix(sky, vec3(0.95, 0.95, 0.88) * 1.4, moon);
  // stars
  if (uStars > 0.01 && h > 0.0) {
    vec3 p = d * 260.0;
    vec3 cell = floor(p);
    float r = hash13(cell);
    if (r > 0.993) {
      vec3 c = cell + 0.5 + (vec3(hash13(cell + 1.7), hash13(cell + 3.1), hash13(cell + 5.3)) - 0.5) * 0.6;
      float dd = length(p - c);
      float tw = 0.7 + 0.3 * sin(uTime * (2.0 + r * 40.0) + r * 100.0);
      float star = smoothstep(0.12, 0.0, dd) * tw * (r - 0.993) / 0.007;
      sky += vec3(0.9, 0.95, 1.0) * star * 2.4 * uStars * smoothstep(0.0, 0.15, h) * (1.0 - moon);
    }
    // faint milky band
    float band = exp(-pow(dot(d, normalize(vec3(0.4, 0.5, -0.75))) * 5.0, 2.0));
    sky += vec3(0.05, 0.06, 0.09) * band * uStars * smoothstep(0.0, 0.3, h);
  }
  sky = mix(sky, uFogColor, uInCloud);
  gl_FragColor = vec4(sky, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Sky {
  readonly mesh: THREE.Mesh;
  constructor(env: Environment) {
    const geo = new THREE.SphereGeometry(1000, 32, 16);
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...env.uniforms },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    this.mesh.name = "sky";
  }
  update(camera: THREE.Camera): void {
    this.mesh.position.copy(camera.position);
  }
  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
