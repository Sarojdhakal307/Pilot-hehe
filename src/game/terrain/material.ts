import * as THREE from "three";
import { FOG_GLSL, TOWN_GLSL } from "../effects/shaderlib";
import type { Environment } from "../effects/environment";
import type { TerrainHeader } from "./heightfield";
import { PAVEMENT_REACH } from "../world/airport";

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
#ifdef STREAMED
attribute vec4 shade; // open sky, sunlight, permanent snow, water
attribute vec4 cover; // forest, crops, built-up, bare
varying vec4 vCover;
varying vec2 vIceWater;
varying vec2 vTile;
#else
attribute vec2 shade;
#endif
uniform vec4 uCities[${MAX_CITIES}];
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vShade;
varying float vUrban;
#ifdef STREAMED
// height, and how far the parent tile's surface is above it
attribute vec2 hm;
uniform float uSplit;
uniform float uAlt;
uniform float uCurve;
#endif
void main() {
#ifdef STREAMED
  vec4 wp = modelMatrix * vec4(position.x, hm.x, position.z, 1.0);
  vec2 rel = wp.xz - cameraPosition.xz;
  // a tile is replaced by its parent at 2 * uSplit * its size: melt into the parent's shape before that
  float k = smoothstep(0.7, 0.95, length(vec3(rel, uAlt)) / (2.0 * uSplit * length(modelMatrix[0].xyz)));
  wp.y = hm.x + hm.y * k;
#else
  vec4 wp = modelMatrix * vec4(position, 1.0);
#endif
  vWorld = wp.xyz;
  vNormal = normal;
#ifdef STREAMED
  vShade = shade.xy;
  vIceWater = shade.zw;
  vCover = cover;
  vTile = position.xz;
  vUrban = cover.z;
#else
  vShade = shade;
  float u = 0.0;
  for (int i = 0; i < ${MAX_CITIES}; i++) {
    vec4 c = uCities[i];
    float d = distance(wp.xz, c.xy);
    u = max(u, 1.0 - smoothstep(c.z * 0.35, c.z, d));
  }
  vUrban = u;
#endif
#ifdef STREAMED
  // modelViewMatrix is computed in double precision, so ground far from the world origin doesn't jitter;
  // the earth's curve lowers distant ground
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(position.x, wp.y, position.z, 1.0) - viewMatrix * vec4(0.0, dot(rel, rel) * uCurve, 0.0, 0.0));
#else
  gl_Position = projectionMatrix * viewMatrix * wp;
#endif
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uWater;
uniform sampler2D uNoise;
uniform vec4 uWaterXf;
uniform vec2 uCrest;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uSkyZenith;
uniform vec3 uSkyHorizon;
uniform float uSnowLine;
uniform float uSnowCover;
uniform float uNight;
uniform float uTime;
uniform float uCloudCover;
uniform vec3 uJetPos;
uniform vec3 uJetFwd;
uniform vec3 uJetRight;
uniform float uJetShadow;
uniform vec4 uNearRect;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vShade;
varying float vUrban;
#ifdef STREAMED
uniform sampler2D uMask;
uniform sampler2D uTown;
uniform float uTownSize;
uniform float uBoxes;
uniform sampler2D uAirport;
uniform vec4 uAirportRect; // north-west corner, one over the size
uniform sampler2D uSatLight;
uniform sampler2D uSatColour;
uniform vec4 uSatRect; // the same
uniform float uSat;
varying vec4 vCover;
varying vec2 vIceWater;
varying vec2 vTile;
${TOWN_GLSL}
#endif
${FOG_GLSL}

void main() {
#ifdef FAR_TERRAIN
  if (vWorld.x > uNearRect.x && vWorld.x < uNearRect.z && vWorld.z > uNearRect.y && vWorld.z < uNearRect.w) discard;
#endif
  vec3 N = normalize(vNormal);
  float h = vWorld.y;
  float slope = 1.0 - N.y;
  vec2 p = vWorld.xz;
  float camDist = length(vWorld - cameraPosition);
  // close up, roughen the surface with two octaves of detail relief (gullies, boulders, tree clumps)
  float nearK = 1.0 - smoothstep(900.0, 7000.0, camDist);
  if (nearK > 0.0) {
    float d0 = texture2D(uNoise, p / 140.0).g, dx = texture2D(uNoise, (p + vec2(6.0, 0.0)) / 140.0).g, dz = texture2D(uNoise, (p + vec2(0.0, 6.0)) / 140.0).g;
    float e0 = texture2D(uNoise, p / 23.0).b, ex = texture2D(uNoise, (p + vec2(1.5, 0.0)) / 23.0).b, ez = texture2D(uNoise, (p + vec2(0.0, 1.5)) / 23.0).b;
    vec3 bump = vec3(d0 - dx, 0.0, d0 - dz) * 3.2 + vec3(e0 - ex, 0.0, e0 - ez) * 1.6;
#ifdef STREAMED
    bump *= mix(0.5, 1.0, smoothstep(0.05, 0.3, slope)); // plains and towns are smooth
#endif
    N = normalize(N + bump * nearK * (0.35 + slope));
  }
  vec4 nA = texture2D(uNoise, p / 2400.0);
  vec4 nB = texture2D(uNoise, p / 310.0);
  float nFine = texture2D(uNoise, p / 37.0).b;
  float n1 = nA.r, n2 = nB.g, n3 = nB.b;
  float hj = h + (n1 - 0.5) * 520.0;
#ifdef STREAMED
  // true scale: distances are 3x the classic map's, and slopes a third as steep
  float north = smoothstep(-9000.0, 42000.0, (uCrest.x * p.x + uCrest.y) - p.y);
  slope = min(1.0, slope * 1.5);
#else
  float north = smoothstep(-3000.0, 14000.0, (uCrest.x * p.x + uCrest.y) - p.y);
#endif

  vec3 cField = mix(vec3(0.33, 0.40, 0.15), vec3(0.52, 0.50, 0.27), n2);
  cField = mix(cField, vec3(0.22, 0.32, 0.11), step(0.6, nFine) * 0.6);
  vec3 cForest = mix(vec3(0.075, 0.16, 0.055), vec3(0.15, 0.24, 0.085), n2 * 0.7 + nFine * 0.3);
#ifdef STREAMED
  // seen from the air, real woods and fields are far darker and browner than the classic palette
  // (fields, terraces, grass and towns are set from the satellite's averages around Kathmandu)
  cField = mix(vec3(0.22, 0.23, 0.145), vec3(0.33, 0.305, 0.215), n2);
  cField = mix(cField, vec3(0.17, 0.205, 0.115), step(0.6, nFine) * 0.6);
  cForest = mix(vec3(0.10, 0.137, 0.075), vec3(0.165, 0.195, 0.105), n2 * 0.7 + nFine * 0.3);
#endif
  // canopy texture: clumps of trees with darker gaps between them
  float clump = texture2D(uNoise, p / 15.0).a;
  cForest *= 0.72 + 0.5 * smoothstep(0.3, 0.75, clump);
  vec3 cTerrace = mix(vec3(0.44, 0.40, 0.21), vec3(0.30, 0.35, 0.14), nFine);
#ifdef STREAMED
  cTerrace = mix(vec3(0.325, 0.295, 0.19), vec3(0.225, 0.25, 0.13), nFine);
#endif
  vec3 cAlpine = mix(vec3(0.27, 0.28, 0.15), vec3(0.42, 0.36, 0.25), n2);
  vec3 cRock = mix(vec3(0.30, 0.28, 0.26), vec3(0.46, 0.43, 0.39), nFine * 0.6 + n3 * 0.4);
  // layered strata on cliffs, warped so the bands follow the rock
  float strata = sin(h / 24.0 + n3 * 9.0 + nFine * 2.0);
#ifdef STREAMED
  strata *= 1.0 - 0.9 * smoothstep(1500.0, 9000.0, camDist); // whole mountains are in view: no stripes across them
#endif
  cRock *= 0.86 + 0.16 * strata + 0.08 * (n2 - 0.5);
  vec3 cArid = mix(vec3(0.52, 0.44, 0.32), vec3(0.63, 0.55, 0.42), n2);
  vec3 cSnow = vec3(0.93, 0.95, 1.0);
  vec3 cGravel = mix(vec3(0.52, 0.50, 0.46), vec3(0.62, 0.60, 0.56), nFine);

#ifdef STREAMED
  // mapped land cover, with the edges between classes broken up
  vec4 land = smoothstep(vec4(0.3), vec4(0.7), vCover + (nB.g * 0.6 + nFine * 0.4 - 0.5) * 0.5);
  float forest = land.x;
  vec3 cGrass = mix(vec3(0.185, 0.21, 0.12), vec3(0.275, 0.265, 0.18), n2);
  vec3 col = mix(cGrass, cAlpine, smoothstep(2900.0, 4000.0, hj));
  col = mix(col, cArid, north * smoothstep(3200.0, 4200.0, hj));
  col = mix(col, mix(cField, cTerrace, smoothstep(0.03, 0.14, slope)), land.y);
  col = mix(col, mix(cGravel * 0.85, cRock, smoothstep(0.1, 0.35, slope)), land.w);
  col = mix(col, cRock, smoothstep(0.38, 0.66, slope + (n3 - 0.5) * 0.25) * smoothstep(1500.0, 3200.0, hj));
  col = mix(col, cForest * mix(vec3(1.0), vec3(0.72, 0.8, 0.9), smoothstep(2500.0, 3300.0, hj)), forest * (1.0 - smoothstep(0.7, 0.95, slope)));
#else
  vec3 col = cField;
  col = mix(col, cForest, smoothstep(180.0, 650.0, hj) * (0.55 + 0.45 * n1));
  float terr = smoothstep(450.0, 800.0, hj) * (1.0 - smoothstep(1900.0, 2600.0, hj)) * (1.0 - smoothstep(0.07, 0.28, slope));
  col = mix(col, cTerrace, terr * smoothstep(0.42, 0.62, n1 * 0.6 + n2 * 0.4));
  col = mix(col, cAlpine, smoothstep(3200.0, 4200.0, hj));
  col = mix(col, cArid, north * smoothstep(2600.0, 3700.0, hj));
  col = mix(col, cRock, smoothstep(0.32, 0.6, slope + (n3 - 0.5) * 0.25) * smoothstep(1200.0, 3200.0, hj));
  col = mix(col, cRock, smoothstep(4700.0, 5300.0, hj) * (1.0 - north * 0.6));
#endif

  float snowLine = uSnowLine + north * 800.0 + (n2 - 0.5) * 450.0;
  float snow = smoothstep(snowLine - 160.0, snowLine + 160.0, hj) * (1.0 - smoothstep(0.5, 0.74, slope + (nFine - 0.5) * 0.15));
  snow = max(snow, uSnowCover * smoothstep(1700.0, 2900.0, hj) * (1.0 - smoothstep(0.35, 0.6, slope)));
#ifdef STREAMED
  snow = max(snow * (1.0 - forest * 0.8), smoothstep(0.35, 0.65, vIceWater.x + (n3 - 0.5) * 0.3)); // glaciers
#endif
  col = mix(col, cSnow, snow);

#ifdef STREAMED
  // clamped: antialiased triangle edges read past the vertex values, and a negative colour turns black
  float urban = clamp(vUrban, 0.0, 1.0) * (0.65 + 0.35 * nFine) * (1.0 - snow);
  // past the range where buildings are drawn, the ground takes the colour of roofs, walls and the gaps between them
  float yards = smoothstep(0.52, 0.78, nFine * 0.55 + nB.g * 0.45);
  vec3 cYard = mix(mix(vec3(0.25, 0.235, 0.21), vec3(0.345, 0.32, 0.285), nFine), vec3(0.18, 0.215, 0.11), yards * 0.75);
  vec3 cTown = mix(vec3(0.24, 0.22, 0.2), vec3(0.42, 0.385, 0.345), texture2D(uNoise, p / 90.0).a);
  cTown = mix(cTown, vec3(0.36, 0.275, 0.235), smoothstep(0.45, 0.8, n3) * 0.5);
  cTown = mix(cTown, vec3(0.17, 0.205, 0.11), yards * 0.5);
  cTown = mix(cYard, cTown, smoothstep(5000.0, 8000.0, camDist));
  col = mix(col, cTown, min(1.0, urban * 1.15));
  // the valley as the satellite sees it; its 10 m pixels are too coarse up close, where the drawn ground and its grain show through
  float photo = 0.0, seenFar = 0.0; // and how far the picture's own roofs, shadows and roads are enough
  vec2 dpx = dFdx(p), dpy = dFdy(p);
  vec2 satUv = (p - uSatRect.xy) * uSatRect.zw, satIn = min(satUv, 1.0 - satUv) / max(uSatRect.zw, vec2(1e-9));
  float satEdge = min(satIn.x, satIn.y) + (n1 - 0.5) * 2500.0;
  if (uSat > 0.0 && satEdge > 300.0 && min(satIn.x, satIn.y) > 0.0) {
    photo = uSat * smoothstep(300.0, 4500.0, satEdge) * smoothstep(0.0, 800.0, min(satIn.x, satIn.y)) * mix(0.6, 1.0, smoothstep(200.0, 1800.0, camDist)) * (1.0 - snow);
    vec2 gx = dpx * uSatRect.zw, gy = dpy * uSatRect.zw;
    vec3 seen = texture2DGradEXT(uSatColour, satUv, gx, gy).rgb;
    seen *= min(texture2DGradEXT(uSatLight, satUv, gx, gy).r / max(dot(seen, vec3(0.3, 0.59, 0.11)), 0.02), 2.5);
    seen *= seen; // stored as square roots
    float grain = mix(0.78 + 0.44 * nFine, (0.72 + 0.5 * smoothstep(0.3, 0.75, clump)) * 1.05, forest);
    seen *= mix(1.0, grain, 1.0 - smoothstep(1200.0, 6000.0, camDist));
    seen = mix(seen, seen * vec3(0.95, 1.0, 0.97), urban); // bricks look pinker through haze than they are
    col = mix(col, seen, photo);
    seenFar = photo * smoothstep(mix(1800.0, 3200.0, uBoxes), mix(5500.0, 8000.0, uBoxes), camDist);
  }
#else
  float urban = vUrban * (0.65 + 0.35 * nFine) * (1.0 - snow);
  col = mix(col, mix(vec3(0.48, 0.45, 0.41), vec3(0.64, 0.6, 0.54), nFine), urban * 0.8);
#endif

  // water mask: rivers (strength 0.16..0.94) and lakes (1.0)
#ifdef STREAMED
  // distances to the nearest bank and road edge: half is the edge itself
  vec2 mask = texture2D(uMask, vTile).rg;
  float wm = max(mask.r > 0.0 ? clamp(0.39 + (mask.r - 0.5) * 1.25, 0.0, 1.0) : 0.0, smoothstep(0.4, 0.95, vIceWater.y) * 0.72);
  float aa = clamp(fwidth(mask.g), 0.02, 0.5);
  float road = smoothstep(0.5 - aa, 0.5 + aa, mask.g) * (1.0 - smoothstep(9000.0, 15000.0, camDist));
#else
  vec2 wuv = (p - uWaterXf.xy) * uWaterXf.zw;
  float wm = texture2D(uWater, wuv).r;
#endif
  float gravel = smoothstep(0.2, 0.32, wm) * (1.0 - smoothstep(1800.0, 3200.0, h)) * (1.0 - snow) * (1.0 - smoothstep(0.15, 0.35, slope));
#ifdef STREAMED
  gravel *= 1.0 - 0.7 * photo; // the picture has its own river banks
#endif
  col = mix(col, cGravel, gravel * 0.75);
  // water only lies on near-flat ground: the coarse mask must not paint lakes up the banks
#ifdef STREAMED
  // mapped water stays water in a steep gorge; roads cross it on bridges
  float water = smoothstep(0.34, 0.44, wm) * (1.0 - snow * 0.8) * (1.0 - smoothstep(0.45, 0.7, slope)) * (1.0 - road);
  col = mix(col, vec3(0.37, 0.355, 0.335) * (0.88 + 0.24 * nFine), road * (1.0 - snow * 0.7) * (1.0 - 0.6 * seenFar));
#else
  float water = smoothstep(0.34, 0.44, wm) * (1.0 - snow * 0.8) * (1.0 - smoothstep(0.12, 0.3, slope));
#endif

#ifdef STREAMED
  // the airport's taxiways and aprons, from a picture of distances to their edges and lines (see drawPavement)
  float apron = 0.0;
  vec2 apUv = (p - uAirportRect.xy) * uAirportRect.zw, apX = dFdx(apUv), apY = dFdy(apUv);
  float px = max(length(dFdx(p)), length(dFdy(p))); // metres per pixel
  if (uAirportRect.z > 0.0 && camDist < 25000.0 && apUv.x > 0.0 && apUv.x < 1.0 && apUv.y > 0.0 && apUv.y < 1.0) {
    vec4 ap = (texture2DGradEXT(uAirport, apUv, apX, apY) - 0.5) * ${(PAVEMENT_REACH * 2).toFixed(1)};
    float aaA = max(0.12, px * 0.6), paved = smoothstep(-aaA, aaA, ap.r), slab = smoothstep(-aaA, aaA, ap.a);
    // worn, oily grass beside the pavement
    col = mix(col, vec3(0.30, 0.275, 0.225), smoothstep(-5.0, -0.2, ap.r) * 0.45 * (1.0 - paved));
    vec3 asphalt = vec3(0.235, 0.235, 0.235) * (0.9 + 0.2 * nFine) * (0.94 + 0.12 * n2);
    vec3 concrete = vec3(0.40, 0.395, 0.375) * (0.93 + 0.14 * n2);
    // slabs of 7.5 m in line with the runway
    vec2 sl = vec2(p.x * 0.9171 + p.y * 0.3987, p.y * 0.9171 - p.x * 0.3987) / 7.5, sf = abs(fract(sl) - 0.5);
    float joint = smoothstep(0.5 - (0.07 + px) / 7.5, 0.5 - 0.02 / 7.5, max(sf.x, sf.y)) * min(1.0, 0.14 / (px + 0.07));
    concrete *= (0.95 + 0.1 * fract(sin(dot(floor(sl), vec2(12.9898, 78.233))) * 43758.5453)) * (1.0 - 0.45 * joint);
    concrete *= 1.0 - 0.28 * smoothstep(0.62, 0.9, nFine * 0.6 + clump * 0.4); // oil stains
    vec3 pave = mix(asphalt, concrete, slab);
    // rubber and dust along the wheel tracks
    pave *= 1.0 - 0.13 * smoothstep(4.5, 2.0, ap.b) * (1.0 - slab);
    // yellow: the centre line, and a double line where the asphalt ends
    float thin = px * 0.5 + 0.06, line = (1.0 - smoothstep(0.22, 0.22 + thin, abs(ap.g))) * step(ap.b, 3.5);
    line = max(line, (1.0 - slab) * max(1.0 - smoothstep(0.1, 0.1 + thin, abs(ap.r - 0.8)), 1.0 - smoothstep(0.1, 0.1 + thin, abs(ap.r - 1.35))) * step(3.5, ap.b) * step(ap.b, 14.0)); // service roads are farther from any taxi line
    line *= min(1.0, 0.45 / (px + 0.05));
    pave = mix(pave, vec3(0.72, 0.5, 0.1), line * 0.9);
    col = mix(col, pave, paved);
    N = normalize(mix(N, normalize(vNormal), paved));
    // pools of floodlight along the edges
    apron = slab * (0.6 + 0.4 * pow(0.5 + 0.5 * cos(sl.x * 0.9) * cos(sl.y * 0.9), 2.0));
  }
#endif

#ifdef STREAMED
  // the tile's buildings from above: their roofs (the boxes stop long before the eye does) and the shadows they cast
  float built = 0.0, builtShade = 0.0;
  // where only some are drawn as boxes, the others would be flat shapes up close: leave all of that out
  float town = mix(smoothstep(900.0, 1600.0, camDist), 1.0, uBoxes);
  vec2 roofs = texture2D(uTown, vTile).rg;
  if (town > 0.0 && camDist < 12000.0) {
    float fade = 1.0 - smoothstep(9000.0, 12000.0, camDist), painted = smoothstep(350.0, 1100.0, camDist);
    built = smoothstep(1.0, 2.6, roofs.r * 60.0) * town;
    col = mix(col, roofColor(roofs.g), built * painted * fade * (1.0 - 0.75 * seenFar));
    vec2 toSun = uSunDir.xz / max(uSunDir.y, 0.2) / uTownSize;
    for (int i = 0; i < 4; i++) {
      float s = i == 0 ? 2.0 : i == 1 ? 4.6 : i == 2 ? 7.8 : 12.0;
      builtShade = max(builtShade, smoothstep(-1.7, 0.3, texture2D(uTown, vTile + toSun * s).r * 60.0 - s));
    }
    builtShade *= (1.0 - built * painted) * fade * town * (1.0 - 0.75 * seenFar);
  }
#endif

  // the palette above is authored in display-ish values; move it towards linear albedo so
  // lit slopes keep their saturation through ACES instead of washing out to pastel
  col = pow(col, vec3(1.4)) * 1.12;

  // lighting: sun with baked terrain shadows + sky ambient with baked AO
  // a chunk whose shading hasn't been baked yet has zeros here: light it plainly instead of black
  bool baked = vShade.x > 0.0;
  float ao = baked ? vShade.x : 0.85, vis = baked ? vShade.y : 1.0;
#ifdef STREAMED
  ao = min(ao, 1.0);
  vis = clamp(vis, 0.0, 1.0) * (1.0 - builtShade * 0.9);
  // less sky between close walls
  ao *= 1.0 - 0.45 * town * (1.0 - 0.75 * seenFar) * smoothstep(0.5, 9.0, texture2D(uTown, vTile, 2.5).r * 60.0) * (1.0 - built);
#endif
  vec3 viewDir = normalize(vWorld - cameraPosition);

  // soft jet shadow cast along the sun direction
  vec3 rel = vWorld - uJetPos;
  float along = dot(rel, uSunDir);
  vec3 perp = rel - uSunDir * along;
  float fx = dot(perp, uJetRight), fz = dot(perp, uJetFwd);
  float halfSpan = 5.0 * clamp((8.0 - fz) / 15.0, 0.15, 1.0) + 1.4;
  float blur = 1.0 + max(-along, 0.0) * 0.02;
  float inside = (1.0 - smoothstep(halfSpan - blur, halfSpan + blur, abs(fx))) * (1.0 - smoothstep(7.5 - blur, 7.5 + blur, abs(fz)));
  // exp() only of non-positive values: far toward the sun it would overflow to Inf, and 0 * Inf is NaN (black)
  float jetSh = inside * step(along, 0.0) * uJetShadow * exp(min(along, 0.0) / 250.0);

  float ndl = max(dot(N, uSunDir), 0.0);
  // drifting cloud shadows (big soft patches that move with the wind)
  vec2 cloudUv = (p + uTime * vec2(18.0, 7.0)) / 11000.0;
  float cloudShade = smoothstep(0.52, 0.78, texture2D(uNoise, cloudUv).r * 0.7 + texture2D(uNoise, cloudUv * 3.1).g * 0.3) * smoothstep(0.15, 0.6, uCloudCover);
  vis *= 1.0 - cloudShade * 0.6;
  vec3 amb = mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5) * ao;
  vec3 c = col * (uSunColor * ndl * vis * (1.0 - jetSh * 0.75) + amb);
  vec3 refl = reflect(viewDir, N);
  c += snow * uSunColor * pow(max(dot(refl, uSunDir), 0.0), 24.0) * 0.12 * vis;

  if (water > 0.0) {
    // Lakes (mask 1.0) are deep and still; rivers are glacial, milky turquoise and run fast.
    float lake = smoothstep(0.95, 0.99, wm);
    float camDist = length(vWorld - cameraPosition);
    // wind waves: a few directional (Gerstner-style) swells plus two scrolling noise octaves.
    // Their slopes give the normal; amplitude fades with distance so far water doesn't sparkle-alias.
    vec2 wind = normalize(vec2(0.93, 0.36));
    vec2 slope = vec2(0.0);
    vec4 dirs = vec4(wind, normalize(wind + vec2(-0.5, 0.6)));
    vec3 kfreq = vec3(0.045, 0.083, 0.16);
    vec3 kspd = sqrt(9.81 * kfreq); // deep-water dispersion
    float ph0 = dot(p, dirs.xy) * kfreq.x - uTime * kspd.x;
    float ph1 = dot(p, dirs.zw) * kfreq.y - uTime * kspd.y;
    float ph2 = dot(p, vec2(-dirs.y, dirs.x)) * kfreq.z - uTime * kspd.z;
    slope += dirs.xy * cos(ph0) * 0.09 + dirs.zw * cos(ph1) * 0.06 + vec2(-dirs.y, dirs.x) * cos(ph2) * 0.035;
    float far = smoothstep(600.0, 9000.0, camDist);
    vec2 flow = lake > 0.5 ? wind * 0.8 : wind * 3.0;
    vec2 rip = texture2D(uNoise, p / 70.0 + uTime * flow * 0.004).rg - 0.5;
    rip += (texture2D(uNoise, p / 23.0 - uTime * flow.yx * 0.009).ba - 0.5) * 0.6;
#ifdef STREAMED
    slope *= 1.0 - smoothstep(200.0, 2500.0, camDist); // a big lake in full view would show the swell as stripes
#endif
    slope = slope * (1.0 - far * 0.8) + rip * mix(0.16, 0.05, far) * (lake > 0.5 ? 0.6 : 1.3);
    vec3 wn = normalize(vec3(slope.x, 1.0, slope.y));
    float cosV = max(dot(-viewDir, wn), 0.0);
    float fres = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
    // depth colour: the shallow fringe (mask fading near the shore) is lighter and greener
    float depth = smoothstep(0.44, 0.9, wm);
    vec3 deep = mix(vec3(0.16, 0.36, 0.38), vec3(0.03, 0.12, 0.17), lake);
    vec3 shallow = mix(vec3(0.36, 0.52, 0.5), vec3(0.18, 0.34, 0.32), lake);
    vec3 wcol = mix(shallow, deep, depth);
#ifdef STREAMED
    // the hills' rivers carry silt: olive grey up close to towns and fields, milky blue only near the snows
    wcol = mix(wcol, mix(vec3(0.27, 0.28, 0.215), vec3(0.14, 0.175, 0.145), depth), (1.0 - lake) * (1.0 - smoothstep(1500.0, 2600.0, h)) * 0.85);
#endif
    // light that enters the water scatters back out, absorbed more in deep water
    vec3 wc = wcol * (uSunColor * (0.18 + 0.12 * (1.0 - depth)) * vis + amb * 0.9);
    // reflection of the sky dome along the reflected ray
    vec3 R = reflect(viewDir, wn);
    vec3 skyR = mix(uSkyHorizon, uSkyZenith, pow(clamp(R.y, 0.0, 1.0), 0.42));
    skyR = mix(skyR, uFogColor, 0.35);
    wc = mix(wc, skyR * (1.0 - cloudShade * 0.35), clamp(fres, 0.0, 1.0) * 0.92);
    // sun glitter: sharp up close, a broad soft path toward the sun far away
    float sunR = max(dot(R, uSunDir), 0.0);
    wc += uSunColor * (pow(sunR, mix(600.0, 90.0, far)) * mix(3.0, 1.2, far) + pow(sunR, 12.0) * 0.06) * vis * (1.0 - uNight * 0.9);
    // foam: crest whitecaps on rivers and a broken fringe along every shoreline
    float fn1 = texture2D(uNoise, p / 9.0 + uTime * flow * 0.02).r;
    // a narrow broken line right at the water's edge, lapping in and out
    float edge = 1.0 - smoothstep(0.35, 0.4 + 0.02 * sin(uTime * 1.1 + p.x * 0.03), wm);
    float shore = edge * smoothstep(0.55, 0.8, fn1);
    float rapids = (1.0 - lake) * smoothstep(0.78, 0.95, fn1 + slope.x * 1.5) * 0.35;
    // foam is a close-up detail: from altitude it would outline every river in white
    float foam = max(shore, rapids) * (1.0 - smoothstep(250.0, 1400.0, camDist));
    wc = mix(wc, vec3(0.9, 0.93, 0.95) * (uSunColor * 0.45 * vis + amb), foam * 0.5);
    c = mix(c, wc, water);
  }

  // city glow at night: warm speckles over urban ground
  float lights = urban * uNight * smoothstep(0.55, 0.9, texture2D(uNoise, p / 55.0).a * 0.5 + nFine * 0.6);
#ifdef STREAMED
  // street lights between the buildings; past them, the whole town as a patchy glow (far speckles average out to nothing)
  float farTown = smoothstep(1500.0, 4500.0, camDist);
  lights = mix(lights * 0.45, urban * uNight * (0.035 + 0.2 * smoothstep(0.45, 0.8, nB.a) + 0.28 * built * step(0.6, fract(roofs.g * 17.3))), farTown);
#endif
  c += vec3(1.0, 0.62, 0.28) * lights * 1.6;
#ifdef STREAMED
  c += col * vec3(1.0, 0.82, 0.58) * apron * uNight * 0.3; // floodlit aprons
#endif

  c = applyFog(c, vWorld);
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function localUniforms(water: THREE.Texture, noise: THREE.Texture, waterXf: THREE.Vector4): TerrainUniforms {
  return {
    uWater: { value: water },
    uNoise: { value: noise },
    uWaterXf: { value: waterXf },
    uCities: { value: Array.from({ length: MAX_CITIES }, () => new THREE.Vector4(1e9, 1e9, 1, 0)) },
    uCrest: { value: new THREE.Vector2() },
    uJetPos: { value: new THREE.Vector3(0, -1e6, 0) },
    uJetFwd: { value: new THREE.Vector3(0, 0, -1) },
    uJetRight: { value: new THREE.Vector3(1, 0, 0) },
    uJetShadow: { value: 0 },
    uNearRect: { value: new THREE.Vector4(1, 1, -1, -1) },
  };
}

/** Effective earth radius for sight lines: light bends down a little, which hides some of the curve. */
export const EARTH_CURVE = 1 / (2 * 6371000 * (7 / 6));

/**
 * The streamed world's material: its own palette, with level blending and the earth's curve in the vertex shader.
 * townSize: side of the tiles that carry buildings (m).
 */
export function createStreamedMaterial(env: Environment, noise: THREE.Texture, townSize: number) {
  // water comes from each tile's own picture (uMask); the classic water map stays empty
  const dry = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  dry.needsUpdate = true;
  const blank = new THREE.DataTexture(new Uint8Array(2), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
  blank.needsUpdate = true;
  const local = localUniforms(dry, noise, new THREE.Vector4(0, 0, 0, 0));
  const stream = { uSplit: { value: 1.5 }, uAlt: { value: 0 }, uCurve: { value: EARTH_CURVE }, uMask: { value: blank as THREE.Texture }, uTown: { value: blank as THREE.Texture }, uTownSize: { value: townSize }, uBoxes: { value: 1 }, uAirport: { value: blank as THREE.Texture }, uAirportRect: { value: new THREE.Vector4() },
    uSatLight: { value: blank as THREE.Texture }, uSatColour: { value: blank as THREE.Texture }, uSatRect: { value: new THREE.Vector4() }, uSat: { value: 0 } };
  const material = new THREE.ShaderMaterial({ uniforms: { ...env.uniforms, ...local, ...stream }, vertexShader: VERT, fragmentShader: FRAG, defines: { STREAMED: 1 } });
  return { material, uniforms: local, stream, waterTex: dry, blank };
}

export function createTerrainMaterials(env: Environment, header: TerrainHeader, water: Uint8Array, noise: THREE.Texture) {
  const waterTex = new THREE.DataTexture(water, header.cols, header.rows, THREE.RedFormat, THREE.UnsignedByteType);
  waterTex.magFilter = THREE.LinearFilter;
  waterTex.minFilter = THREE.LinearFilter;
  waterTex.generateMipmaps = false;
  waterTex.wrapS = waterTex.wrapT = THREE.ClampToEdgeWrapping;
  waterTex.needsUpdate = true;
  const w = header.cell * header.cols, hgt = header.cell * header.rows;
  // half a cell offset so texel centres sit on grid samples
  const local = localUniforms(waterTex, noise, new THREE.Vector4(header.minX - header.cell / 2, header.minZ - header.cell / 2, 1 / w, 1 / hgt));
  const uniforms = { ...env.uniforms, ...local };
  const near = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG });
  const far = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, defines: { FAR_TERRAIN: 1 } });
  return { near, far, uniforms: local, waterTex };
}
