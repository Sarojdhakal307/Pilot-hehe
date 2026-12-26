/**
 * The analytics event list, shared by the browser (what it may send) and the server (what it
 * accepts). Anything not listed here is dropped. Events describe how the game is used; they never
 * carry IP addresses, positions, chat or anything typed by the player.
 */

type PropType = "str" | "num" | "bool";

export const EVENTS = {
  /** A page load of the game. */
  session_start: { device: "str", browser: "str", lang: "str", registered: "bool", first: "bool", tier: "num" },
  /** The tab closed or was hidden for good; secs = time since session_start. */
  session_end: { secs: "num" },
  /** Loading finished: ms from navigation to the menu. */
  load: { ms: "num" },
  /** Onboarding steps, each sent at most once per session: menu, flight, takeoff, landmark, gate. */
  funnel: { step: "str" },
  /** A run started in this mode. */
  mode: { mode: "str" },
  /** The aircraft and paint a run started with. */
  aircraft: { aircraft: "str", paint: "str" },
  /** A feature used: hangar, customiser, tutorial_done, tutorial_skip, mp_create, mp_join, mp_leave, voice, crew, formation, replay, map, guide. */
  feature: { f: "str" },
  /** A setting changed (the setting's name only, never its value). */
  setting: { key: "str" },
  /** Seconds spent in each frame-rate band since the last batch, at the given quality tier. */
  perf: { tier: "num", device: "str", s60: "num", s30: "num", s0: "num" },
  /** The game stepped quality down (or up) on its own. */
  quality_auto: { from: "num", to: "num" },
  /** A JavaScript error or a lost WebGL context: message only, no stack or URL. */
  error: { kind: "str", msg: "str" },
} as const satisfies Record<string, Record<string, PropType>>;

export type EventName = keyof typeof EVENTS;
export type EventProps = Record<string, string | number | boolean>;

export const FUNNEL_STEPS = ["load", "menu", "flight", "takeoff", "landmark"] as const;

/** Limits enforced on both sides. */
export const LIMITS = {
  maxEvents: 60,
  maxBodyBytes: 16 * 1024,
  maxString: 64,
  maxErrorString: 200,
  /** Oldest event offset accepted in a batch (ms before sending). */
  maxAgeMs: 60 * 60 * 1000,
};

export function isEventName(n: unknown): n is EventName {
  return typeof n === "string" && Object.prototype.hasOwnProperty.call(EVENTS, n);
}

/** Keeps only the listed properties with the right types; trims strings. */
export function cleanProps(name: EventName, raw: unknown): EventProps {
  const spec = EVENTS[name] as Record<string, PropType>;
  const out: EventProps = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const src = raw as Record<string, unknown>;
  const max = name === "error" ? LIMITS.maxErrorString : LIMITS.maxString;
  for (const [k, type] of Object.entries(spec)) {
    const v = src[k];
    if (type === "str" && typeof v === "string") out[k] = v.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
    else if (type === "num" && typeof v === "number" && Number.isFinite(v)) out[k] = Math.round(Math.max(-1e9, Math.min(1e9, v)) * 100) / 100;
    else if (type === "bool" && typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** One event on the wire: [name, ms before the batch was sent, props]. */
export type WireEvent = [EventName, number, EventProps];

export interface WireBatch {
  /** Random visitor id kept in this browser (not linked to an IP or account). */
  v: string;
  /** Random id for this page load. */
  s: string;
  /** Device class: desktop, phone or tablet. */
  d: string;
  e: WireEvent[];
}

const ID = /^[a-z0-9]{8,32}$/;

/** Validates a received batch; returns null if it is malformed. Unknown events are dropped. */
export function parseBatch(raw: unknown): { visitor: string; session: string; device: string; events: { name: EventName; ageMs: number; props: EventProps }[] } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.v !== "string" || !ID.test(b.v) || typeof b.s !== "string" || !ID.test(b.s) || !Array.isArray(b.e)) return null;
  const device = b.d === "phone" || b.d === "tablet" ? b.d : "desktop";
  const events = [];
  for (const ev of b.e.slice(0, LIMITS.maxEvents)) {
    if (!Array.isArray(ev) || !isEventName(ev[0])) continue;
    const age = typeof ev[1] === "number" && Number.isFinite(ev[1]) ? Math.max(0, Math.min(LIMITS.maxAgeMs, ev[1])) : 0;
    events.push({ name: ev[0], ageMs: Math.round(age), props: cleanProps(ev[0], ev[2]) });
  }
  return { visitor: b.v, session: b.s, device, events };
}
