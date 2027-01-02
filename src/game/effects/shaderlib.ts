// GLSL shared by the custom materials. Uses the shared environment uniforms (see environment.ts).

/** Exponential height fog with sun-tinted in-scattering (cheap aerial perspective). */
export const FOG_GLSL = /* glsl */ `
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFar;

float fogAmount(vec3 worldPos, out vec3 dir) {
  vec3 V = worldPos - cameraPosition;
  float dist = length(V);
  dir = V / max(dist, 1e-3);
  float camH = max(cameraPosition.y, 0.0);
  float k = dir.y * uFogFalloff * dist;
  float integ = abs(k) > 1e-4 ? (1.0 - exp(-k)) / k : 1.0;
  float amount = uFogDensity * exp(-camH * uFogFalloff) * dist * integ;
  float f = 1.0 - exp(-amount);
  return max(f, smoothstep(uFar * 0.55, uFar * 0.95, dist));
}

vec3 fogColorFor(vec3 dir) {
  float s = pow(max(dot(dir, uSunDir), 0.0), 8.0);
  return mix(uFogColor, uFogColor * 0.4 + uSunColor * 0.35, s * 0.6);
}

vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 dir;
  float f = fogAmount(worldPos, dir);
  return mix(col, fogColorFor(dir), clamp(f, 0.0, 1.0));
}
`;

/** Wall and roof colours of the real world's buildings, by colour number (0..1). */
export const TOWN_GLSL = /* glsl */ `
vec3 wallColor(float k) {
  // brick, cream, white, ochre, pink, bare concrete
  return k < 0.2 ? vec3(0.375, 0.25, 0.205) : k < 0.44 ? vec3(0.53, 0.47, 0.37) : k < 0.6 ? vec3(0.60, 0.585, 0.55)
    : k < 0.7 ? vec3(0.48, 0.385, 0.285) : k < 0.77 ? vec3(0.50, 0.42, 0.385) : vec3(0.40, 0.385, 0.36);
}
vec3 roofColor(float k) {
  // concrete, painted concrete, brick tile, rusty and blue sheet metal
  float k2 = fract(k * 7.31), tone = 0.85 + 0.3 * fract(k * 23.7);
  return (k2 < 0.58 ? vec3(0.37, 0.355, 0.33) : k2 < 0.72 ? vec3(0.49, 0.475, 0.45) : k2 < 0.83 ? vec3(0.365, 0.265, 0.225) : k2 < 0.94 ? vec3(0.36, 0.275, 0.235) : vec3(0.25, 0.33, 0.41)) * tone;
}
`;

export const HASH_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
