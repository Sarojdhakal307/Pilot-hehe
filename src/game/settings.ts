import type { Action, Settings } from "./types";
import { VIEW_MODES, WORLD_THEMES, GRADE_IDS, HANGAR_LIGHTS, ASSIST_LEVELS } from "./types";
import { CLASSIC_STARTS, startsIn } from "./world/starts";
import { AIRCRAFT_IDS, SKIN_IDS, isSkin, sanitizeMod, type PaintMod, type SkinId } from "./aircraft/catalog";

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  pitchUp: ["KeyW", "ArrowDown"],
  pitchDown: ["KeyS", "ArrowUp"],
  rollLeft: ["KeyA", "ArrowLeft"],
  rollRight: ["KeyD", "ArrowRight"],
  yawLeft: ["KeyQ"],
  yawRight: ["KeyE"],
  throttleUp: ["ShiftLeft", "ShiftRight", "Equal"],
  throttleDown: ["ControlLeft", "ControlRight", "Minus"],
  afterburner: ["Space"],
  view: ["KeyC"],
  map: ["KeyM"],
  pause: ["KeyP", "Escape"],
  guide: ["KeyH"],
  fullscreen: ["KeyF"],
  theme: ["KeyT"],
  gear: ["KeyG"],
  mute: ["KeyN"],
  fire: ["KeyJ", "Enter"],
  missile: ["KeyK"],
  target: ["KeyR"],
  flares: ["KeyX"],
  formation: ["KeyL"],
  controls: ["KeyY"],
  radio: ["KeyV"],
  intercom: ["KeyB"],
};

/** Short label for a KeyboardEvent.code, for key hints. */
export const keyName = (code: string) =>
  code.replace(/^Key/, "").replace(/^Digit/, "").replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("ArrowLeft", "←").replace("ArrowRight", "→")
    .replace("ShiftLeft", "L-Shift").replace("ShiftRight", "R-Shift").replace("ControlLeft", "L-Ctrl").replace("ControlRight", "R-Ctrl")
    .replace("Equal", "+").replace("Minus", "−").replace("Escape", "Esc");

export function defaultSettings(isTouch: boolean, isLowEnd: boolean): Settings {
  return {
    quality: "auto",
    bloom: !isTouch,
    motionBlur: false,
    grade: "natural",
    showFps: false,
    volume: { master: 0.8, engine: 0.8, effects: 0.9, music: 0.35 },
    muted: false,
    music: false,
    bindings: structuredClone(DEFAULT_BINDINGS),
    invertY: false,
    assist: "assisted",
    sensitivity: { pitch: 1, roll: 1, yaw: 1 },
    mouseFlight: false,
    gamepad: true,
    controlScheme: "auto",
    touch: {
      steer: "joystick",
      size: 1,
      opacity: 0.7,
      sensitivity: 1,
      deadZone: 0.08,
      haptics: true,
      layout: {
        stick: { x: 0, y: 0, hidden: false },
        throttle: { x: 0, y: 0, hidden: false },
        yaw: { x: 0, y: 0, hidden: false },
        buttons: { x: 0, y: 0, hidden: false },
      },
    },
    view: "chase-near",
    worldTheme: "morning",
    uiTheme: "nepal",
    hudColor: "green",
    colorBlind: false,
    reducedMotion: typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches,
    hudScale: 1,
    analytics: true,
    units: { speed: "kmh", alt: "m" },
    language: "en",
    orientation: "landscape",
    copilotVoice: false,
    voice: { enabled: false, intercom: "open", formationOpen: true, radioFx: true, volume: 1 },
    hints: true,
    raceGhost: true,
    startLocation: "kathmandu",
    realStart: "kathmandu",
    mountainPlane: false,
    liveTraffic: false,
    liveSky: false,
    tutorialDone: false,
    aircraft: "fighter",
    skin: "himal",
    paintMods: {},
    favPaints: [],
    hangarLight: "world",
    ...(isLowEnd ? { bloom: false } : {}),
  };
}

/**
 * Deep-merges stored values over defaults, keeping only keys that exist in the defaults and
 * whose types match. Protects against corrupted, partial or old-schema data.
 */
export function sanitize<T>(defaults: T, stored: unknown): T {
  if (stored === null || typeof stored !== typeof defaults) return defaults;
  if (Array.isArray(defaults)) {
    if (!Array.isArray(stored)) return defaults;
    return stored.filter((v) => typeof v === typeof (defaults[0] ?? v)) as T;
  }
  if (typeof defaults === "object" && defaults !== null) {
    const out = { ...defaults } as Record<string, unknown>;
    const src = stored as Record<string, unknown>;
    for (const k of Object.keys(out)) if (k in src) out[k] = sanitize((defaults as Record<string, unknown>)[k], src[k]);
    return out as T;
  }
  if (typeof defaults === "number" && !Number.isFinite(stored as number)) return defaults;
  return stored as T;
}

const ENUMS: Partial<Record<keyof Settings, readonly string[]>> = {
  quality: ["auto", "low", "medium", "high", "ultra", "cinematic"],
  view: VIEW_MODES,
  worldTheme: WORLD_THEMES,
  uiTheme: ["nepal", "dark", "light", "contrast"],
  hudColor: ["green", "amber", "cyan"],
  language: ["en", "ne"],
  orientation: ["landscape", "any"],
  startLocation: CLASSIC_STARTS,
  realStart: startsIn("real"),
  controlScheme: ["auto", "keyboard", "touch"],
  aircraft: AIRCRAFT_IDS,
  skin: SKIN_IDS,
  grade: GRADE_IDS,
  hangarLight: HANGAR_LIGHTS,
  assist: ASSIST_LEVELS,
};

/** sanitize() plus enum checks, so an unknown stored value falls back to its default. */
/** Keeps only known paint ids with valid, clamped overrides. */
export function sanitizePaintMods(v: unknown): Partial<Record<SkinId, PaintMod>> {
  const out: Partial<Record<SkinId, PaintMod>> = {};
  if (!v || typeof v !== "object") return out;
  for (const [k, m] of Object.entries(v as Record<string, unknown>)) {
    const mod = isSkin(k) ? sanitizeMod(m) : undefined;
    if (mod) out[k as SkinId] = mod;
  }
  return out;
}

export function sanitizeSettings(defaults: Settings, stored: unknown): Settings {
  const s = sanitize(defaults, stored);
  const rec = s as unknown as Record<string, unknown>;
  for (const [k, allowed] of Object.entries(ENUMS)) {
    if (!allowed!.includes(rec[k] as string)) rec[k] = (defaults as unknown as Record<string, unknown>)[k];
  }
  // paint data has dynamic keys, which the generic merge drops: validate it here
  const st = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  s.paintMods = sanitizePaintMods(st.paintMods);
  s.favPaints = Array.isArray(st.favPaints) ? [...new Set(st.favPaints.filter(isSkin))] : [];
  // W/S were swapped in the defaults: move players still on the old default pair to the new one.
  const b = s.bindings;
  if (b.pitchUp?.join() === "KeyS,ArrowDown" && b.pitchDown?.join() === "KeyW,ArrowUp") {
    b.pitchUp = [...DEFAULT_BINDINGS.pitchUp];
    b.pitchDown = [...DEFAULT_BINDINGS.pitchDown];
  }
  s.hudScale = Math.min(1.4, Math.max(0.85, s.hudScale));
  if (!["joystick", "drag", "tilt"].includes(s.touch.steer)) s.touch.steer = defaults.touch.steer;
  if (!["kmh", "mph"].includes(s.units.speed)) s.units.speed = "kmh";
  if (!["m", "ft"].includes(s.units.alt)) s.units.alt = "m";
  if (!["open", "ptt"].includes(s.voice.intercom)) s.voice.intercom = "open";
  return s;
}
