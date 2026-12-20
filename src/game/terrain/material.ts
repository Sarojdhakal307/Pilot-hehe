import * as THREE from "three";
import { FOG_GLSL } from "../effects/shaderlib";
import type { Environment } from "../effects/environment";
import type { TerrainHeader } from "./heightfield";

export const MAX_CITIES = 14;

export interface TerrainUniforms {
  uWater: { value: THREE.Texture };
  uNoise: { value: THREE.Texture };
  uWaterXf: { value: THREE.Vector4 };
  uCities: { value: THREE.Vector4[] };
  uCrest: { value: THREE.Vector2 };
  uJetPos: { value: THREE.Vector3 };
  uJetFwd: { value: THREE.Vector3 };
  uJetRight: { value: THREE.Vector3 };
  uJetShadow: { value: number };
  uNearRect: { value: THREE.Vector4 };
}

const VERT = /* glsl */ `
attribute vec2 shade;
uniform vec4 uCities[${MAX_CITIES}];
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vShade;
varying float vUrban;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normal;
  vShade = shade;
  float u = 0.0;
  for (int i = 0; i < ${MAX_CITIES}; i++) {
    vec4 c = uCities[i];
    float d = distance(wp.xz, c.xy);
    u = max(u, 1.0 - smoothstep(c.z * 0.35, c.z, d));
  }
  vUrban = u;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uWater;
uniform sampler2D uNoise;
uniform vec4 uWaterXf;
uniform vec2 uCrest;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform float uSnowLine;
uniform float uSnowCover;
uniform float uNight;
uniform float uTime;
uniform vec3 uJetPos;
uniform vec3 uJetFwd;
uniform vec3 uJetRight;
uniform float uJetShadow;
uniform vec4 uNearRect;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vShade;
varying float vUrban;
${FOG_GLSL}

void main() {
#ifdef FAR_TERRAIN
  if (vWorld.x > uNearRect.x && vWorld.x < uNearRect.z && vWorld.z > uNearRect.y && vWorld.z < uNearRect.w) discard;
#endif
  vec3 N = normalize(vNormal);
  float h = vWorld.y;
  float slope = 1.0 - N.y;
  vec2 p = vWorld.xz;
  vec4 nA = texture2D(uNoise, p / 2400.0);
  vec4 nB = texture2D(uNoise, p / 310.0);
  float nFine = texture2D(uNoise, p / 37.0).b;
  float n1 = nA.r, n2 = nB.g, n3 = nB.b;
  float hj = h + (n1 - 0.5) * 520.0;
  float north = smoothstep(-3000.0, 14000.0, (uCrest.x * p.x + uCrest.y) - p.y);

  vec3 cField = mix(vec3(0.33, 0.40, 0.15), vec3(0.52, 0.50, 0.27), n2);
  cField = mix(cField, vec3(0.22, 0.32, 0.11), step(0.6, nFine) * 0.6);
  vec3 cForest = mix(vec3(0.085, 0.17, 0.06), vec3(0.16, 0.25, 0.09), n2 * 0.7 + nFine * 0.3);
  vec3 cTerrace = mix(vec3(0.44, 0.40, 0.21), vec3(0.30, 0.35, 0.14), nFine);
  vec3 cAlpine = mix(vec3(0.27, 0.28, 0.15), vec3(0.42, 0.36, 0.25), n2);
  vec3 cRock = mix(vec3(0.30, 0.28, 0.26), vec3(0.46, 0.43, 0.39), nFine * 0.6 + n3 * 0.4);
  vec3 cArid = mix(vec3(0.52, 0.44, 0.32), vec3(0.63, 0.55, 0.42), n2);
  vec3 cSnow = vec3(0.93, 0.95, 1.0);
  vec3 cGravel = mix(vec3(0.52, 0.50, 0.46), vec3(0.62, 0.60, 0.56), nFine);

  vec3 col = cField;
  col = mix(col, cForest, smoothstep(180.0, 650.0, hj) * (0.55 + 0.45 * n1));
  float terr = smoothstep(450.0, 800.0, hj) * (1.0 - smoothstep(1900.0, 2600.0, hj)) * (1.0 - smoothstep(0.07, 0.28, slope));
  col = mix(col, cTerrace, terr * smoothstep(0.42, 0.62, n1 * 0.6 + n2 * 0.4));
  col = mix(col, cAlpine, smoothstep(3200.0, 4200.0, hj));
  col = mix(col, cArid, north * smoothstep(2600.0, 3700.0, hj));
  col = mix(col, cRock, smoothstep(0.32, 0.6, slope + (n3 - 0.5) * 0.25) * smoothstep(1200.0, 3200.0, hj));
  col = mix(col, cRock, smoothstep(4700.0, 5300.0, hj) * (1.0 - north * 0.6));

  float snowLine = uSnowLine + north * 800.0 + (n2 - 0.5) * 450.0;
  float snow = smoothstep(snowLine - 160.0, snowLine + 160.0, hj) * (1.0 - smoothstep(0.5, 0.74, slope + (nFine - 0.5) * 0.15));
  snow = max(snow, uSnowCover * smoothstep(1700.0, 2900.0, hj) * (1.0 - smoothstep(0.35, 0.6, slope)));
  col = mix(col, cSnow, snow);

  float urban = vUrban * (0.65 + 0.35 * nFine) * (1.0 - snow);
  col = mix(col, mix(vec3(0.48, 0.45, 0.41), vec3(0.64, 0.6, 0.54), nFine), urban * 0.8);

  // water mask: rivers (strength 0.16..0.94) and lakes (1.0)
  vec2 wuv = (p - uWaterXf.xy) * uWaterXf.zw;
  float wm = texture2D(uWater, wuv).r;
  float gravel = smoothstep(0.2, 0.32, wm) * (1.0 - smoothstep(1800.0, 3200.0, h)) * (1.0 - snow);
  col = mix(col, cGravel, gravel * 0.75);
  float water = smoothstep(0.34, 0.44, wm) * (1.0 - snow * 0.8);

  // the palette above is authored in display-ish values; move it towards linear albedo so
  // lit slopes keep their saturation through ACES instead of washing out to pastel
  col = pow(col, vec3(1.4)) * 1.12;

  // lighting: sun with baked terrain shadows + sky ambient with baked AO
  float ao = vShade.x, vis = vShade.y;
  vec3 viewDir = normalize(vWorld - cameraPosition);

  // soft jet shadow cast along the sun direction
  vec3 rel = vWorld - uJetPos;
  float along = dot(rel, uSunDir);
  vec3 perp = rel - uSunDir * along;
  float fx = dot(perp, uJetRight), fz = dot(perp, uJetFwd);
  float halfSpan = 5.0 * clamp((8.0 - fz) / 15.0, 0.15, 1.0) + 1.4;
  float blur = 1.0 + max(-along, 0.0) * 0.02;
  float inside = (1.0 - smoothstep(halfSpan - blur, halfSpan + blur, abs(fx))) * (1.0 - smoothstep(7.5 - blur, 7.5 + blur, abs(fz)));
  float jetSh = inside * step(along, 0.0) * uJetShadow * exp(along / 250.0);

  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * ao;
  vec3 c = col * (uSunColor * ndl * vis * (1.0 - jetSh * 0.75) + amb);
  vec3 refl = reflect(viewDir, N);
  c += snow * uSunColor * pow(max(dot(refl, uSunDir), 0.0), 24.0) * 0.12 * vis;

  if (water > 0.0) {
    vec2 rip = (texture2D(uNoise, p / 90.0 + uTime * vec2(0.012, 0.007)).rg - 0.5) * 0.08;
    vec3 wn = normalize(vec3(rip.x, 1.0, rip.y));
    float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-viewDir, wn), 0.0), 5.0);
    vec3 wcol = mix(vec3(0.07, 0.17, 0.2), vec3(0.24, 0.42, 0.44), smoothstep(0.95, 0.99, wm) * 0.3 + 0.35);
    vec3 wc = wcol * (uSunColor * 0.25 * vis + amb) ;
    wc = mix(wc, uFogColor * 1.1, fres * 0.85);
    wc += uSunColor * pow(max(dot(reflect(viewDir, wn), uSunDir), 0.0), 180.0) * 1.6 * vis;
    c = mix(c, wc, water);
  }

  // city glow at night: warm speckles over urban ground
  float lights = urban * uNight * smoothstep(0.55, 0.9, texture2D(uNoise, p / 55.0).a * 0.5 + nFine * 0.6);
  c += vec3(1.0, 0.62, 0.28) * lights * 1.6;

  c = applyFog(c, vWorld);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createTerrainMaterials(env: Environment, header: TerrainHeader, water: Uint8Array, noise: THREE.Texture) {
  const waterTex = new THREE.DataTexture(water, header.cols, header.rows, THREE.RedFormat, THREE.UnsignedByteType);
  waterTex.magFilter = THREE.LinearFilter;
  waterTex.minFilter = THREE.LinearFilter;
  waterTex.generateMipmaps = false;
  waterTex.wrapS = waterTex.wrapT = THREE.ClampToEdgeWrapping;
  waterTex.needsUpdate = true;
  const w = header.cell * header.cols, hgt = header.cell * header.rows;
  const local: TerrainUniforms = {
    uWater: { value: waterTex },
    uNoise: { value: noise },
    // half a cell offset so texel centres sit on grid samples
    uWaterXf: { value: new THREE.Vector4(header.minX - header.cell / 2, header.minZ - header.cell / 2, 1 / w, 1 / hgt) },
    uCities: { value: Array.from({ length: MAX_CITIES }, () => new THREE.Vector4(1e9, 1e9, 1, 0)) },
    uCrest: { value: new THREE.Vector2() },
    uJetPos: { value: new THREE.Vector3(0, -1e6, 0) },
    uJetFwd: { value: new THREE.Vector3(0, 0, -1) },
    uJetRight: { value: new THREE.Vector3(1, 0, 0) },
    uJetShadow: { value: 0 },
    uNearRect: { value: new THREE.Vector4(1, 1, -1, -1) },
  };
  const uniforms = { ...env.uniforms, ...local };
  const near = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const far = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, defines: { FAR_TERRAIN: 1 } });
  return { near, far, uniforms: local, waterTex };
}
