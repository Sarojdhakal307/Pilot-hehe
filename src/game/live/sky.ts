// The sky over Nepal right now: the real sun, with the clouds and haze Kathmandu airport reports.
import { DEG, RAD, clamp, smoothstep } from "../core/math";
import { baseTheme, blendThemes, type ThemeParams } from "../world/themes";
import type { LiveWeather } from "./data";

/** Height (degrees) and compass direction of the sun, good to about half a degree. */
export function sunAt(ms: number, lon: number, lat: number): { elev: number; azim: number } {
  const d = ms / 86400000 - 10957.5; // days since noon, 1 January 2000
  const g = (357.529 + 0.98560028 * d) * DEG, L = 280.459 + 0.98564736 * d;
  const ecl = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG, tilt = (23.439 - 3.6e-7 * d) * DEG;
  const ra = Math.atan2(Math.cos(tilt) * Math.sin(ecl), Math.cos(ecl)), dec = Math.asin(Math.sin(tilt) * Math.sin(ecl));
  const hour = (280.46062 + 360.98564737 * d + lon) * DEG - ra, p = lat * DEG;
  const elev = Math.asin(Math.sin(p) * Math.sin(dec) + Math.cos(p) * Math.cos(dec) * Math.cos(hour));
  const azim = Math.atan2(-Math.sin(hour), Math.tan(dec) * Math.cos(p) - Math.sin(p) * Math.cos(hour));
  return { elev: elev * RAD, azim: (azim * RAD + 360) % 360 };
}

/** Lighting for the sun's height, between the game's own themes, then the reported clouds and haze. */
export function liveSky(ms: number, weather: LiveWeather | null, out: ThemeParams): ThemeParams {
  const sun = sunAt(ms, 84.5, 28), low = baseTheme(sun.azim < 180 ? "morning" : "sunset", true), noon = baseTheme("noon", true), night = baseTheme("night", true);
  if (sun.elev >= 4) blendThemes(low, noon, smoothstep(8, 38, sun.elev), out);
  else blendThemes(night, low, smoothstep(-9, 4, sun.elev), out);
  // the night's light is a moon that stays put; by day the sun is where it really is
  const day = smoothstep(0, 4, sun.elev);
  out.sunElev += (Math.max(3, sun.elev) - out.sunElev) * day;
  out.sunAzim += ((((sun.azim - out.sunAzim + 540) % 360) + 360) % 360 - 180) * day;
  if (!weather) return out;
  out.clouds = clamp(weather.cover, 0, 1);
  // reported above the airport (1,338 m); never so low that the cloud layer fills the valleys
  if (weather.base !== null) out.cloudBase = clamp(1338 + weather.base, 2600, 7000);
  const dull = smoothstep(0.6, 1, weather.cover) * 0.45;
  out.sunColor = [out.sunColor[0] * (1 - dull), out.sunColor[1] * (1 - dull), out.sunColor[2] * (1 - dull)];
  out.sunDisc *= 1 - dull * 1.6;
  out.fogDensity *= 1 + clamp(10000 / weather.visibility - 1, 0, 6) * 0.5;
  return out;
}
