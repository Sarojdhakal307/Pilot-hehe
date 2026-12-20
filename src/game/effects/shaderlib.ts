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

export const HASH_GLSL = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;
