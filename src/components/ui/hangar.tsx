"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { HangarLight, Settings, WorldThemeId } from "@/game/types";
import type { Engine } from "@/game/engine";
import {
  AIRCRAFT, AIRCRAFT_IDS, chosenAircraft, COLLECTIONS, MOD_LIMITS, Pattern, SKINS, SKIN_IDS, applyMod, randomMod, sanitizeMod,
  type AircraftId, type PaintCollection, type PaintMod, type SkinDef, type SkinId,
} from "@/game/aircraft/catalog";
import { Slider } from "./common";
import { PAINT_LEVEL, paintUnlocked } from "@/game/progression/cosmetics";
import { Icon } from "./icons";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const unhex = (s: string) => parseInt(s.slice(1), 16);
const STAT_NAMES: Array<[keyof (typeof AIRCRAFT)["fighter"]["stats"], string]> = [["speed", "Speed"], ["agility", "Agility"], ["armor", "Armour"], ["stealth", "Stealth"]];
const LIGHTS: Array<[HangarLight, string, WorldThemeId | null]> = [
  ["world", "World", null], ["daylight", "Daylight", "noon"], ["golden", "Golden hour", "sunset"], ["overcast", "Overcast", "snowy"], ["night", "Night", "night"],
];
type Filter = "all" | PaintCollection | "fav";

/** A CSS swatch that hints at the paint pattern (in the paint's own, possibly customised, colours). */
export function skinBackground(s: SkinDef): string {
  const [a, b, c] = s.colors.map(hex);
  switch (s.pattern) {
    case Pattern.TwoTone: return `linear-gradient(180deg, ${a} 55%, ${b} 55%)`;
    case Pattern.Camo: return `radial-gradient(circle at 30% 35%, ${b} 22%, transparent 23%), radial-gradient(circle at 70% 70%, ${c} 20%, transparent 21%), radial-gradient(circle at 75% 20%, ${b} 14%, transparent 15%), ${a}`;
    case Pattern.Splinter: return `linear-gradient(35deg, ${a} 30%, ${b} 30% 55%, ${c} 55% 72%, ${a} 72%)`;
    case Pattern.Tiger: return `repeating-linear-gradient(100deg, ${a} 0 7px, ${b} 7px 11px)`;
    case Pattern.Digital: return `conic-gradient(${b} 0 25%, ${a} 0 50%, ${c} 0 75%, ${a} 0) 0 0 / 10px 10px`;
    case Pattern.Waves: return `repeating-linear-gradient(160deg, ${a} 0 9px, ${c} 9px 15px, ${b} 15px 21px)`;
    case Pattern.Chevron: return `repeating-linear-gradient(60deg, ${a} 0 11px, ${b} 11px 16px, ${c} 16px 17px)`;
    case Pattern.Blocks: return `linear-gradient(90deg, ${b} 35%, transparent 35%) 0 0 / 18px 11px, linear-gradient(0deg, ${c} 30%, transparent 30%) 4px 3px / 23px 15px, ${a}`;
    case Pattern.Carbon: return `conic-gradient(${a} 25%, ${b} 0 50%, ${a} 0 75%, ${b} 0) 0 0 / 6px 6px`;
    case Pattern.Brushed: return `repeating-linear-gradient(0deg, rgba(255,255,255,0.12) 0 1px, transparent 1px 3px), linear-gradient(90deg, ${a} 30%, ${c} 55%, #6b4aa0 75%, ${b})`;
    case Pattern.Circuit: return `linear-gradient(${c} 1px, transparent 1px) 0 4px / 100% 10px, linear-gradient(90deg, ${c} 1px, transparent 1px) 6px 0 / 14px 100%, ${a}`;
    case Pattern.Mountains: return `linear-gradient(to top, ${c} 0 22%, transparent 22%), conic-gradient(from 135deg at 50% 30%, ${b} 0 90deg, transparent 0) 0 0 / 20px 100%, ${a}`;
    case Pattern.Dragon: return `radial-gradient(circle at 50% 100%, transparent 45%, ${b} 46% 56%, transparent 57%) 0 0 / 10px 8px, ${a}`;
    case Pattern.Flames: return `radial-gradient(ellipse 60% 30% at 0% 30%, ${b}, #ff7314 55%, ${c} 80%, transparent 82%), radial-gradient(ellipse 50% 25% at 0% 75%, ${b}, #ff7314 55%, ${c} 80%, transparent 82%), ${a}`;
    case Pattern.Jungle: return `radial-gradient(circle at 20% 30%, ${b} 18%, transparent 19%), radial-gradient(circle at 55% 60%, ${c} 22%, transparent 23%), radial-gradient(circle at 85% 25%, ${b} 16%, transparent 17%), radial-gradient(circle at 40% 85%, ${b} 14%, transparent 15%), ${a}`;
    case Pattern.Shards: return `linear-gradient(60deg, ${a} 33%, ${b} 33% 55%, ${a} 55% 70%, ${c} 70%)`;
    case Pattern.Tonal: return `conic-gradient(${a} 25%, ${b} 0 50%, ${c} 0 75%, ${a} 0) 0 0 / 22px 14px`;
    default:
      if (s.iridescence && s.iridescence > 0.5) return `linear-gradient(135deg, ${a}, ${b} 50%, ${c})`;
      if (s.iridescence) return `linear-gradient(135deg, ${a} 30%, ${b} 60%, ${c})`;
      if (s.metalness > 0.8) return `linear-gradient(135deg, ${a}, #ffffff 45%, ${b} 60%, ${a} 80%)`;
      return `linear-gradient(135deg, ${b}, ${a} 60%)`;
  }
}

function Bars({ n }: { n: number }) {
  return (
    <span className="flex gap-0.5" aria-label={`${n} of 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className="h-1.5 w-4 rounded-sm" style={{ background: i <= n ? "var(--accent-2)" : "rgba(255,255,255,0.15)" }} />
      ))}
    </span>
  );
}

const chip = (on: boolean): CSSProperties => ({
  borderColor: on ? "var(--accent-2)" : undefined,
  background: on ? "color-mix(in srgb, var(--accent-2) 18%, var(--panel-2))" : undefined,
});

/**
 * Hangar: pick the aircraft and its paint, tweak the paint, and inspect it under different light.
 * The game keeps rendering behind the panel with the camera orbiting the real jet, so the preview
 * is exactly what other pilots will see in flight. Drag the background to orbit, scroll to zoom.
 */
export function HangarScreen({ settings, engine, onUpdate, onBack, onShowcase, level = null, preview = false }: {
  settings: Settings;
  /** The Real Nepal world: also offers the mountain plane. */
  preview?: boolean;
  engine: Engine | null;
  onUpdate: (patch: Partial<Settings>) => void;
  onBack: () => void;
  /** Pilot level for earned paints; null hides them (progression switched off). */
  level?: number | null;
  /** Turns the orbiting showcase camera on while the hangar is open. */
  onShowcase: (on: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [customOpen, setCustomOpen] = useState(false);
  const [auto, setAuto] = useState(true);
  const aircraft = chosenAircraft(settings, preview ? "real" : "classic"), skin = settings.skin;
  const a = AIRCRAFT[aircraft];
  const base = SKINS[skin];
  // overrides are edited locally and saved shortly after the last change (each save rebuilds the jet)
  // the draft belongs to one paint; picking another paint shows that paint's saved overrides
  const [draft, setDraft] = useState<{ skin: SkinId; mod: PaintMod | undefined } | null>(null);
  const mod = draft && draft.skin === skin ? draft.mod : settings.paintMods[skin];
  const latest = useRef({ settings, onUpdate });
  useEffect(() => { latest.current = { settings, onUpdate }; });
  const commitMod = (forSkin: SkinId, next: PaintMod | undefined) => {
    const clean = sanitizeMod(next);
    setDraft({ skin: forSkin, mod: clean });
    const { settings: s, onUpdate: up } = latest.current;
    const mods = { ...s.paintMods };
    if (clean) mods[forSkin] = clean; else delete mods[forSkin];
    up({ paintMods: mods });
  };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editMod = (patch: PaintMod) => {
    const next = { ...mod, ...patch }, forSkin = skin;
    setDraft({ skin: forSkin, mod: next });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => commitMod(forSkin, next), 160);
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useEffect(() => {
    onShowcase(true);
    ref.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => onShowcase(false);
  }, [onShowcase]);
  // preview lighting while the hangar is open; the world theme comes back on the way out
  useEffect(() => {
    engine?.setPreviewTheme(LIGHTS.find((l) => l[0] === settings.hangarLight)?.[2] ?? null);
  }, [engine, settings.hangarLight]);
  useEffect(() => () => engine?.setPreviewTheme(null), [engine]);
  useEffect(() => {
    engine?.setShowcaseAuto(auto);
    return () => engine?.setShowcaseAuto(true);
  }, [engine, auto]);

  // drag the background to orbit, wheel / pinch-ish to zoom
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const bgDown = (e: React.PointerEvent) => {
    if (e.target !== e.currentTarget) return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const bgMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    engine?.showcaseOrbit(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX; d.y = e.clientY;
  };
  const bgUp = () => { drag.current = null; };
  const bgWheel = (e: React.WheelEvent) => {
    if (e.target !== e.currentTarget) return;
    engine?.showcaseZoom(e.deltaY > 0 ? 1.1 : 0.9);
  };

  // the mountain plane flies in the real world only, so choosing it there leaves the chosen jet alone
  const planes: AircraftId[] = preview ? [...AIRCRAFT_IDS, "stol"] : AIRCRAFT_IDS;
  const pick = (id: AircraftId) => onUpdate(id === "stol" ? { mountainPlane: true } : preview ? { aircraft: id, mountainPlane: false } : { aircraft: id });
  const step = (dir: number) => {
    const i = planes.indexOf(aircraft);
    pick(planes[(i + dir + planes.length) % planes.length]);
  };
  const fav = settings.favPaints.includes(skin);
  const toggleFav = (id: SkinId) => {
    const f = settings.favPaints.includes(id) ? settings.favPaints.filter((x) => x !== id) : [...settings.favPaints, id];
    onUpdate({ favPaints: f });
  };
  const offered = SKIN_IDS.filter((id) => level !== null || PAINT_LEVEL[id] === undefined);
  const shown = offered.filter((id) => filter === "all" || (filter === "fav" ? settings.favPaints.includes(id) : SKINS[id].collection === filter));
  const lockedAt = (id: SkinId) => (level !== null && !paintUnlocked(id, level) ? PAINT_LEVEL[id] ?? null : null);
  const look = applyMod(base, mod);

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-end safe-t safe-b safe-l safe-r sm:items-stretch" role="dialog" aria-label="Hangar"
      onPointerDown={bgDown} onPointerMove={bgMove} onPointerUp={bgUp} onPointerCancel={bgUp} onWheel={bgWheel} style={{ touchAction: "none" }}>
      {/* preview controls, bottom-left over the 3D view */}
      <div className="pointer-events-auto absolute bottom-3 left-3 hidden flex-col gap-2 sm:flex" style={{ maxWidth: "calc(100% - 470px)" }}>
        <div className="panel flex flex-wrap items-center gap-1.5 px-2 py-1.5" role="group" aria-label="Preview lighting">
          <span className="field-label px-1 text-[11px] uppercase tracking-wider">Light</span>
          {LIGHTS.map(([id, label]) => (
            <button key={id} type="button" className="btn h-8 min-h-0 px-2.5 text-xs" aria-pressed={settings.hangarLight === id} style={chip(settings.hangarLight === id)}
              onClick={() => onUpdate({ hangarLight: id })}>{label}</button>
          ))}
        </div>
        <div className="panel flex items-center gap-1.5 px-2 py-1.5" role="group" aria-label="Camera">
          <span className="field-label px-1 text-[11px] uppercase tracking-wider">View</span>
          <button type="button" className="btn h-8 min-h-0 px-2.5 text-xs" aria-pressed={auto} style={chip(auto)} onClick={() => setAuto(!auto)}>⟳ Auto-rotate</button>
          <button type="button" className="btn h-8 min-h-0 w-8 px-0 text-sm" aria-label="Zoom in" onClick={() => engine?.showcaseZoom(0.85)}>+</button>
          <button type="button" className="btn h-8 min-h-0 w-8 px-0 text-sm" aria-label="Zoom out" onClick={() => engine?.showcaseZoom(1.18)}>−</button>
          <button type="button" className="btn h-8 min-h-0 px-2.5 text-xs" onClick={() => engine?.showcaseReset()}>Reset view</button>
          <span className="field-label hidden px-1 text-[11px] lg:inline">Drag to orbit · scroll to zoom</span>
        </div>
      </div>

      <div ref={ref} role="dialog" aria-label="Hangar" className="panel screen-enter m-2 flex max-h-[66%] w-full flex-col sm:m-4 sm:max-h-none sm:w-[440px]">
        <div className="flex items-center gap-3 border-b px-4 py-3" style={{ borderColor: "var(--border)" }}>
          <button type="button" data-back className="btn btn-ghost h-11 w-11 min-h-0 shrink-0 px-0" onClick={onBack} aria-label="Back"><Icon name="back" size={20} /></button>
          <div className="min-w-0">
            <h2 className="text-lg font-extrabold leading-tight tracking-tight">Hangar</h2>
            <div className="field-label truncate">{a.name} · {base.name}{mod ? " (custom)" : ""}</div>
          </div>
        </div>
        <div className="scroll-y flex-1 px-4 py-3">
          {/* aircraft */}
          <h3 className="field-label mb-2 uppercase tracking-wider">Aircraft</h3>
          <div className={`grid gap-1.5 ${preview ? "grid-cols-5" : "grid-cols-4"}`} role="radiogroup" aria-label="Aircraft">
            {planes.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={id === aircraft} onClick={() => pick(id)}
                className="btn h-auto min-h-0 flex-col gap-0 px-1 py-1.5 text-[11px]" style={chip(id === aircraft)}>
                <span className="font-black">{AIRCRAFT[id].name.split(" ")[0]}</span>
                <span className="opacity-70">{AIRCRAFT[id].name.split(" ").slice(1).join(" ")}</span>
              </button>
            ))}
          </div>
          <div className="mt-2 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--border)", background: "var(--panel-2)" }}>
            <div className="flex items-center justify-between gap-2">
              <button type="button" className="btn btn-ghost h-8 min-h-0 w-8 px-0" aria-label="Previous aircraft" onClick={() => step(-1)}>‹</button>
              <div className="text-center">
                <div className="text-base font-black">{a.name}</div>
                <div className="field-label">{a.role}</div>
              </div>
              <button type="button" className="btn btn-ghost h-8 min-h-0 w-8 px-0" aria-label="Next aircraft" onClick={() => step(1)}>›</button>
            </div>
            <p className="mt-1 text-xs opacity-80">{a.blurb}</p>
            <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1">
              {STAT_NAMES.map(([k, label]) => (
                <span key={k} className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                  <span className="opacity-75">{label}</span><Bars n={a.stats[k]} />
                </span>
              ))}
            </div>
          </div>

          {/* paints */}
          <h3 className="field-label mb-2 mt-4 uppercase tracking-wider">Paint · {offered.length} liveries</h3>
          <div className="scroll-x mb-2 flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Paint collection" style={{ touchAction: "pan-x" }}>
            {([["all", "All"], ...COLLECTIONS.filter(([c]) => level !== null || c !== "reward"), ["fav", `★ Favourites${settings.favPaints.length ? ` (${settings.favPaints.length})` : ""}`]] as Array<[Filter, string]>).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={filter === k} className="tab whitespace-nowrap" onClick={() => setFilter(k)}>{label}</button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="field-label py-4 text-center">No favourites yet. Tap ☆ on a paint to keep it here.</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {shown.map((id) => {
                const s = applyMod(SKINS[id], settings.paintMods[id]), on = id === skin, starred = settings.favPaints.includes(id);
                const need = lockedAt(id);
                return (
                  <div key={id} className="relative">
                    <button type="button" aria-pressed={on} disabled={need !== null} onClick={() => onUpdate({ skin: id })}
                      aria-label={need !== null ? `${SKINS[id].name}: unlocks at pilot level ${need}` : undefined}
                      className="btn h-auto w-full flex-col gap-1 px-1.5 py-2 text-xs" style={{ borderColor: on ? "var(--accent)" : undefined, boxShadow: on ? "0 0 0 1px var(--accent)" : undefined, ...(need !== null ? { opacity: 0.6, cursor: "not-allowed" } : {}) }}>
                      <span className="block h-9 w-full rounded-md" style={{ background: skinBackground(s), boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.25)", filter: need !== null ? "grayscale(0.7) brightness(0.7)" : undefined }} />
                      <span className="w-full truncate font-bold">{need !== null ? `Level ${need}` : SKINS[id].name}</span>
                      {settings.paintMods[id] && <span className="absolute left-2 top-2 rounded bg-black/60 px-1 text-[9px] font-bold">CUSTOM</span>}
                    </button>
                    <button type="button" aria-label={starred ? `Remove ${SKINS[id].name} from favourites` : `Add ${SKINS[id].name} to favourites`} aria-pressed={starred}
                      onClick={() => toggleFav(id)} className="absolute right-1.5 top-1.5 h-6 w-6 rounded-full bg-black/55 text-xs leading-6"
                      style={{ color: starred ? "#ffd34d" : "rgba(255,255,255,0.8)" }}>{starred ? "★" : "☆"}</button>
                  </div>
                );
              })}
            </div>
          )}

          {/* selected paint */}
          <div className="mt-3 rounded-xl border px-3 py-2.5" style={{ borderColor: "var(--border)", background: "var(--panel-2)" }}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-sm font-black">{base.name}</div>
                <div className="field-label text-[11px]">{COLLECTIONS.find((c) => c[0] === base.collection)?.[1]} · {base.finish}</div>
              </div>
              <button type="button" className="btn h-8 min-h-0 px-2 text-xs" aria-pressed={fav} onClick={() => toggleFav(skin)} style={{ color: fav ? "#ffd34d" : undefined }}>
                {fav ? "★ Favourite" : "☆ Favourite"}
              </button>
            </div>
            <p className="mt-1 text-xs opacity-80">{base.description}</p>
          </div>

          {/* customise */}
          <div className="mt-3 rounded-xl border" style={{ borderColor: "var(--border)" }}>
            <button type="button" className="flex w-full items-center justify-between px-3 py-2.5 text-sm font-bold" aria-expanded={customOpen} onClick={() => setCustomOpen(!customOpen)}>
              <span className="inline-flex items-center gap-2"><Icon name="palette" size={17} /> Customise this paint{mod ? " · edited" : ""}</span><span aria-hidden>{customOpen ? "▴" : "▾"}</span>
            </button>
            {customOpen && (
              <div className="grid gap-2.5 border-t px-3 py-3" style={{ borderColor: "var(--border)" }}>
                <div className="grid grid-cols-3 gap-2">
                  {(["c1", "c2", "c3"] as const).map((k, i) => (
                    <label key={k} className="flex flex-col items-center gap-1 text-[11px] font-semibold">
                      <input type="color" className="h-9 w-full cursor-pointer rounded-md border-0 bg-transparent p-0" aria-label={["Primary colour", "Secondary colour", "Accent colour"][i]}
                        value={hex(look.colors[i])} onChange={(e) => editMod({ [k]: unhex(e.target.value) })} />
                      {["Primary", "Secondary", "Accent"][i]}
                    </label>
                  ))}
                </div>
                {([
                  ["scale", "Pattern size", look.scale ?? 1, (v: number) => `${v.toFixed(2)}×`],
                  ["metal", "Metallic", look.metalness, undefined],
                  ["rough", "Roughness", look.roughness, undefined],
                  ["clear", "Clearcoat", look.clearcoat ?? 0.3, undefined],
                  ["wear", "Weathering", look.wear ?? 0.5, undefined],
                  ...(base.glow ? [["glow", "Glow", look.glow?.[1] ?? 0, (v: number) => v.toFixed(1)] as const] : []),
                ] as Array<readonly [keyof typeof MOD_LIMITS, string, number, ((v: number) => string) | undefined]>).map(([k, label, v, fmt]) => (
                  <div key={k} className="flex items-center justify-between gap-3 text-xs font-semibold">
                    <span className="w-24 shrink-0 opacity-80">{label}</span>
                    <Slider label={label} min={MOD_LIMITS[k][0]} max={MOD_LIMITS[k][1]} step={0.01} value={v} format={fmt} onChange={(x) => editMod({ [k]: x })} />
                  </div>
                ))}
                <div className="flex gap-2">
                  <button type="button" className="btn h-9 min-h-0 flex-1 text-xs" onClick={() => commitMod(skin, randomMod(base))}><Icon name="dice" size={15} /> Randomise</button>
                  <button type="button" className="btn h-9 min-h-0 flex-1 text-xs" disabled={!mod} onClick={() => commitMod(skin, undefined)}>↺ Reset to original</button>
                </div>
                <p className="field-label text-[11px] leading-relaxed">
                  Changes save automatically and everyone in your room sees them. Your player colour on the wingtips, spine and fin always stays.
                </p>
              </div>
            )}
          </div>
          <p className="field-label mt-3 text-[11px] leading-relaxed">
            Heavier jets take less damage, lighter ones turn tighter, and enemy missiles take longer to lock onto the stealth fighter.
          </p>
        </div>
        <div className="flex gap-2 border-t px-4 py-3" style={{ borderColor: "var(--border)" }}>
          <button type="button" className="btn h-11 px-3 text-sm" onClick={() => { const pool = offered.filter((id) => lockedAt(id) === null); onUpdate({ skin: pool[Math.floor(Math.random() * pool.length)] }); }} aria-label="Random paint"><Icon name="dice" size={18} /></button>
          <button type="button" className="btn btn-primary h-11 flex-1" onClick={onBack}><Icon name="check" size={17} /> Fly the {a.name}</button>
        </div>
      </div>
    </div>
  );
}
