import type { WorldThemeId } from "../types";

type RGB = [number, number, number];

export interface ThemeParams {
  sunElev: number; // degrees
  sunAzim: number; // degrees from north, clockwise
  sunColor: RGB; // already multiplied by intensity
  skyZenith: RGB;
  skyHorizon: RGB;
  fogColor: RGB;
  fogDensity: number;
  fogFalloff: number;
  ambSky: RGB;
  ambGround: RGB;
  exposure: number;
  stars: number;
  night: number;
  clouds: number; // coverage 0..1
  cloudColor: RGB;
  cloudBase: number;
  snowLine: number;
  snowCover: number;
  snowfall: number;
  bloom: number;
  sunDisc: number;
}

const T: Record<Exclude<WorldThemeId, "auto">, ThemeParams> = {
  morning: {
    sunElev: 13, sunAzim: 105, sunColor: [2.1, 1.75, 1.35], skyZenith: [0.28, 0.48, 0.82], skyHorizon: [0.8, 0.8, 0.82],
    fogColor: [0.72, 0.74, 0.78], fogDensity: 5.6e-5, fogFalloff: 1 / 2200, ambSky: [0.42, 0.5, 0.66], ambGround: [0.24, 0.22, 0.2],
    exposure: 1.0, stars: 0, night: 0, clouds: 0.45, cloudColor: [1, 0.95, 0.9], cloudBase: 4200, snowLine: 5100, snowCover: 0, snowfall: 0,
    bloom: 0.55, sunDisc: 1,
  },
  noon: {
    sunElev: 64, sunAzim: 175, sunColor: [2.25, 2.17, 2.05], skyZenith: [0.16, 0.36, 0.78], skyHorizon: [0.62, 0.74, 0.9],
    fogColor: [0.6, 0.7, 0.84], fogDensity: 2.7e-5, fogFalloff: 1 / 2800, ambSky: [0.45, 0.55, 0.72], ambGround: [0.25, 0.24, 0.2],
    exposure: 0.88, stars: 0, night: 0, clouds: 0.55, cloudColor: [1, 1, 1], cloudBase: 5200, snowLine: 5200, snowCover: 0, snowfall: 0,
    bloom: 0.35, sunDisc: 1,
  },
  sunset: {
    sunElev: 4.5, sunAzim: 255, sunColor: [2.3, 1.15, 0.55], skyZenith: [0.2, 0.25, 0.5], skyHorizon: [1.0, 0.56, 0.36],
    fogColor: [0.78, 0.5, 0.4], fogDensity: 5.5e-5, fogFalloff: 1 / 2400, ambSky: [0.38, 0.34, 0.48], ambGround: [0.26, 0.18, 0.14],
    exposure: 1.05, stars: 0.05, night: 0.15, clouds: 0.5, cloudColor: [1, 0.68, 0.5], cloudBase: 4600, snowLine: 5100, snowCover: 0, snowfall: 0,
    bloom: 0.9, sunDisc: 1,
  },
  night: {
    sunElev: 38, sunAzim: 140, sunColor: [0.26, 0.32, 0.48], skyZenith: [0.006, 0.01, 0.03], skyHorizon: [0.035, 0.05, 0.1],
    fogColor: [0.035, 0.05, 0.09], fogDensity: 4e-5, fogFalloff: 1 / 2500, ambSky: [0.05, 0.07, 0.13], ambGround: [0.03, 0.03, 0.04],
    exposure: 1.6, stars: 1, night: 1, clouds: 0.35, cloudColor: [0.25, 0.3, 0.42], cloudBase: 4800, snowLine: 5100, snowCover: 0, snowfall: 0,
    bloom: 1.0, sunDisc: 0,
  },
  snowy: {
    sunElev: 32, sunAzim: 160, sunColor: [1.1, 1.12, 1.2], skyZenith: [0.5, 0.55, 0.62], skyHorizon: [0.74, 0.77, 0.82],
    fogColor: [0.72, 0.75, 0.8], fogDensity: 1.35e-4, fogFalloff: 1 / 3200, ambSky: [0.7, 0.74, 0.82], ambGround: [0.4, 0.4, 0.42],
    exposure: 1.0, stars: 0, night: 0, clouds: 1, cloudColor: [0.86, 0.88, 0.92], cloudBase: 3600, snowLine: 3900, snowCover: 1, snowfall: 1,
    bloom: 0.3, sunDisc: 0.15,
  },
};

/**
 * The real world's daylight: ground as dark as it really is under a lower exposure, a deeper sky, bluer haze,
 * and a noon sun low enough to give buildings and hills a shaded side.
 */
const REAL: typeof T = {
  ...T,
  morning: { ...T.morning, exposure: 0.74, skyZenith: [0.15, 0.33, 0.72], skyHorizon: [0.74, 0.76, 0.82], fogColor: [0.6, 0.67, 0.78], fogDensity: 7.5e-5, cloudBase: 3900 },
  noon: {
    ...T.noon, sunElev: 46, sunAzim: 215, sunColor: [2.45, 2.28, 2.02], exposure: 0.62, skyZenith: [0.085, 0.25, 0.68], skyHorizon: [0.5, 0.68, 0.94],
    fogColor: [0.43, 0.58, 0.82], fogDensity: 5.2e-5, ambSky: [0.4, 0.53, 0.78], ambGround: [0.22, 0.2, 0.17], clouds: 0.6, cloudBase: 4000,
  },
  sunset: { ...T.sunset, exposure: 0.86, cloudBase: 4000 },
  snowy: { ...T.snowy, exposure: 0.8 },
};

const CYCLE: Array<Exclude<WorldThemeId, "auto" | "snowy">> = ["morning", "noon", "sunset", "night"];
/** Real seconds for one full auto day. */
export const AUTO_DAY_SECONDS = 16 * 60;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: RGB, b: RGB, t: number, out: RGB): RGB => {
  out[0] = lerp(a[0], b[0], t); out[1] = lerp(a[1], b[1], t); out[2] = lerp(a[2], b[2], t);
  return out;
};

export function blendThemes(a: ThemeParams, b: ThemeParams, t: number, out: ThemeParams): ThemeParams {
  for (const k of Object.keys(a) as Array<keyof ThemeParams>) {
    const va = a[k], vb = b[k];
    if (Array.isArray(va)) lerp3(va, vb as RGB, t, (out[k] as RGB));
    else if (k === "sunAzim") {
      // shortest path around the compass
      let d = ((vb as number) - (va as number) + 540) % 360 - 180;
      if (Math.abs(d) > 179) d = 0;
      (out[k] as number) = (va as number) + d * t;
    } else (out[k] as number) = lerp(va as number, vb as number, t);
  }
  return out;
}

export function cloneTheme(p: ThemeParams): ThemeParams {
  return JSON.parse(JSON.stringify(p));
}

export function themeParams(id: WorldThemeId, autoTime: number, out: ThemeParams, real = false): ThemeParams {
  const t = real ? REAL : T;
  if (id !== "auto") return blendThemes(t[id], t[id], 0, out);
  const phase = ((autoTime / AUTO_DAY_SECONDS) % 1) * CYCLE.length;
  const i = Math.floor(phase), f = phase - i;
  const s = f * f * (3 - 2 * f);
  return blendThemes(t[CYCLE[i]], t[CYCLE[(i + 1) % CYCLE.length]], s, out);
}

export function baseTheme(id: Exclude<WorldThemeId, "auto">, real = false): ThemeParams {
  return (real ? REAL : T)[id];
}
