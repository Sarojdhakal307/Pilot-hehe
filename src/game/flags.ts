/**
 * Feature flags for unfinished features. A feature ships behind a flag that is off by default.
 * Testers turn it on with `?flags=name` (or `?flags=-name` to turn one off), which is remembered
 * in this browser. Flags are client-only: the server never trusts them.
 */

export const FLAG_DEFAULTS = {
  /** Phase 7: pilot XP, ranks, achievements, passport and rewards (finished: on). */
  progression: true,
  /** Phase 9: free camera and photo export. */
  photoMode: false,
  /** Phase 10: the Landing Challenge mode (finished: on). */
  landingChallenge: true,
  /** Phase 10: the Aerobatic Airshow challenge (finished: on). */
  airshow: true,
  /** Phase 10: the Formation Challenge (finished: on). */
  formation: true,
  /** Phase 10: Sky Trials (finished: on). */
  trials: true,
  /** Phase 10: Search & Rescue (finished: on). */
  rescue: true,
  /** Phase 10: Extreme Weather Survival (finished: on). */
  storm: true,
  /** Real Nepal at true scale (preview): the whole game loads the streamed world, with Explore only. */
  realWorld: false,
} as const satisfies Record<string, boolean>;

export type FlagName = keyof typeof FLAG_DEFAULTS;
export type Flags = Record<FlagName, boolean>;

const KEY = "himaljet:flags";

function isFlag(name: string): name is FlagName {
  return Object.prototype.hasOwnProperty.call(FLAG_DEFAULTS, name);
}

/**
 * Parses overrides such as "photoMode,-analytics" into { photoMode: true, analytics: false }.
 * Unknown names are ignored.
 */
export function parseFlagList(list: string | null | undefined): Partial<Flags> {
  const out: Partial<Flags> = {};
  if (!list) return out;
  for (const part of list.split(",")) {
    const t = part.trim();
    const off = t.startsWith("-");
    const name = off ? t.slice(1) : t;
    if (isFlag(name)) out[name] = !off;
  }
  return out;
}

/** Defaults, then remembered overrides, then this page's query string. */
export function resolveFlags(stored: Partial<Flags>, query: Partial<Flags>): Flags {
  return { ...FLAG_DEFAULTS, ...stored, ...query };
}

function readStored(): Partial<Flags> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const out: Partial<Flags> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isFlag(k) && typeof v === "boolean") out[k] = v;
    return out;
  } catch {
    return {};
  }
}

let cached: Flags | null = null;

/** The flags for this page load (read once). */
export function flags(): Flags {
  if (cached) return cached;
  if (typeof window === "undefined") return { ...FLAG_DEFAULTS };
  const stored = readStored();
  const query = parseFlagList(new URLSearchParams(window.location.search).get("flags"));
  if (Object.keys(query).length) {
    try { window.localStorage.setItem(KEY, JSON.stringify({ ...stored, ...query })); } catch { /* storage unavailable */ }
  }
  cached = resolveFlags(stored, query);
  return cached;
}

export function flag(name: FlagName): boolean {
  return flags()[name];
}
