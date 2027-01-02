// Live aircraft and weather for the real world: the shape the server sends, and how the two public
// feeds are read into it. Pure TypeScript (browser, server and tests). Feeds are untrusted input.
import type { TrafficKind } from "../traffic/schedule";

export interface LivePlane {
  /** The aircraft's public transponder address (hex). */
  id: string;
  kind: TrafficKind;
  /** Flight number and type, e.g. "BHA611 · AT75". */
  label: string;
  lat: number;
  lon: number;
  /** Metres above sea level (pressure altitude); null when on the ground. */
  alt: number | null;
  /** Ground speed and climb (m/s), direction of travel (degrees). */
  speed: number;
  climb: number;
  track: number;
  /** When the position was measured (server time, ms). */
  at: number;
}

export interface LiveWeather {
  /** When it was observed (ms). */
  at: number;
  /** Share of the sky covered, 0..1, and the lowest cloud layer's height above the airport (m), if any. */
  cover: number;
  base: number | null;
  /** Visibility (m), at most 10 km: reports don't say more. */
  visibility: number;
  /** Direction the wind comes from (null: variable or calm), and its speed (m/s). */
  windFrom: number | null;
  wind: number;
  temp: number;
}

export interface LiveData {
  /** Server time (ms). */
  now: number;
  /** null: not available right now. */
  planes: LivePlane[] | null;
  weather: LiveWeather | null;
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[^A-Za-z0-9-]/g, "").slice(0, max) : "");
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const FT = 0.3048, KT = 0.514444;

const PROPS = /^(AT[4-7]|DH[28]|D228|DHC|B190|SF34|JS[34]|L410|F50|E120|C208|PC12|PC6|BE|C1|C2|P28|DA4|SW4|MA60|Y12)/;
function kindOf(type: string, category: string): TrafficKind {
  if (category === "A7") return "helicopter";
  return PROPS.test(type) || category === "A1" ? "turboprop" : "airliner";
}

/** Nepal and a little around it (degrees): what the map has ground for. */
export const LIVE_AREA = { w: 79.6, e: 88.7, s: 26, n: 30.8 };
export const MAX_LIVE = 40;

/**
 * Reads an aircraft list in the format adsb.lol serves. Leaves out military aircraft, and those whose
 * owners asked not to be shown (dbFlags: 1 military, 4 private address, 8 on the FAA's block list).
 */
export function readAircraft(raw: unknown, now: number): LivePlane[] {
  const list = rec(raw).ac, out: LivePlane[] = [];
  if (!Array.isArray(list)) throw new Error("not an aircraft list");
  for (const item of list) {
    const a = rec(item), lat = num(a.lat, LIVE_AREA.s, LIVE_AREA.n), lon = num(a.lon, LIVE_AREA.w, LIVE_AREA.e), id = text(a.hex, 8);
    const age = num(a.seen_pos, 0, 60), speed = num(a.gs, 0, 1200), track = num(a.track, 0, 360), ground = a.alt_baro === "ground";
    const alt = num(a.alt_baro, -1000, 60000);
    if (lat === null || lon === null || !id || age === null || speed === null || track === null || (alt === null && !ground)) continue;
    if (((num(a.dbFlags, 0, 255) ?? 0) & 13) !== 0) continue;
    const type = text(a.t, 4), flight = text(a.flight, 8);
    out.push({
      id, kind: kindOf(type, text(a.category, 2)), label: [flight, type].filter(Boolean).join(" · ") || "no flight number", lat, lon, alt: ground ? null : alt! * FT,
      speed: speed * KT, climb: ((num(a.baro_rate, -12000, 12000) ?? 0) * FT) / 60, track, at: now - age * 1000,
    });
    if (out.length === MAX_LIVE) break;
  }
  return out;
}

const COVER: Record<string, number> = { CLR: 0, SKC: 0, NSC: 0, NCD: 0, CAVOK: 0, FEW: 0.2, SCT: 0.45, BKN: 0.75, OVC: 1, VV: 1 };

/** Reads the newest airport report (METAR) from aviationweather.gov's JSON. */
export function readWeather(raw: unknown): LiveWeather | null {
  if (!Array.isArray(raw)) throw new Error("not a weather report");
  const m = rec(raw[0]), at = num(m.obsTime, 1e9, 1e10), temp = num(m.temp, -50, 60);
  if (at === null || temp === null) return null;
  let cover = COVER[text(m.cover, 5)] ?? 0, base: number | null = null;
  for (const c of Array.isArray(m.clouds) ? m.clouds : []) {
    const layer = rec(c), b = num(layer.base, 0, 60000);
    cover = Math.max(cover, COVER[text(layer.cover, 5)] ?? 0);
    if (b !== null) base = Math.min(base ?? Infinity, b * FT);
  }
  // statute miles; "6+" means more than the report can say
  const miles = typeof m.visib === "string" ? parseFloat(m.visib) : num(m.visib, 0, 100);
  const visibility = miles === null || !Number.isFinite(miles) || miles >= 6 ? 10000 : Math.max(50, miles * 1609);
  return { at: at * 1000, cover, base, visibility, windFrom: num(m.wdir, 0, 360), wind: (num(m.wspd, 0, 200) ?? 0) * KT, temp };
}
