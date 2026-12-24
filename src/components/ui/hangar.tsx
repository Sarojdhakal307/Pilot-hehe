"use client";

import { useEffect, useRef } from "react";
import type { Settings } from "@/game/types";
import { AIRCRAFT, AIRCRAFT_IDS, SKINS, SKIN_IDS, Pattern, type AircraftId, type SkinDef, type SkinId } from "@/game/aircraft/catalog";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const STAT_NAMES: Array<[keyof (typeof AIRCRAFT)["fighter"]["stats"], string]> = [["speed", "Speed"], ["agility", "Agility"], ["armor", "Armour"], ["stealth", "Stealth"]];

/** A CSS swatch that hints at the paint pattern. */
function skinBackground(s: SkinDef): string {
  const [a, b, c] = s.colors.map(hex);
  switch (s.pattern) {
    case Pattern.TwoTone: return `linear-gradient(180deg, ${a} 55%, ${b} 55%)`;
    case Pattern.Camo: return `radial-gradient(circle at 30% 35%, ${b} 22%, transparent 23%), radial-gradient(circle at 70% 70%, ${c} 20%, transparent 21%), radial-gradient(circle at 75% 20%, ${b} 14%, transparent 15%), ${a}`;
    case Pattern.Splinter: return `linear-gradient(35deg, ${a} 30%, ${b} 30% 55%, ${c} 55% 72%, ${a} 72%)`;
    case Pattern.Tiger: return `repeating-linear-gradient(100deg, ${a} 0 7px, ${b} 7px 11px)`;
    case Pattern.Digital: return `conic-gradient(${b} 0 25%, ${a} 0 50%, ${c} 0 75%, ${a} 0) 0 0 / 10px 10px`;
    default: return s.metalness > 0.8 ? `linear-gradient(135deg, ${a}, #fff3c4 45%, ${a} 60%, #8a6a1e)` : `linear-gradient(135deg, ${a}, #3a3f46)`;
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

/**
 * Hangar: pick the aircraft type and paint. The game keeps rendering behind the panel, with the
 * camera circling the jet, so every choice shows on the real model straight away.
 */
export function HangarScreen({ settings, onChange, onBack, onShowcase }: {
  settings: Settings;
  onChange: (aircraft: AircraftId, skin: SkinId) => void;
  onBack: () => void;
  /** Turns the orbiting showcase camera on while the hangar is open. */
  onShowcase: (on: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onShowcase(true);
    ref.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    return () => onShowcase(false);
  }, [onShowcase]);
  const a = AIRCRAFT[settings.aircraft];
  return (
    <div className="absolute inset-0 z-30 flex items-end justify-end safe-t safe-b safe-l safe-r sm:items-stretch" role="dialog" aria-label="Hangar">
      <div ref={ref} className="panel screen-enter m-2 flex max-h-[62%] w-full flex-col sm:m-4 sm:max-h-none sm:w-[420px]">
        <div className="flex items-center gap-3 border-b px-4 py-3" style={{ borderColor: "var(--border)" }}>
          <button type="button" className="btn btn-ghost h-10 min-h-0 px-3" onClick={onBack} aria-label="Back">←</button>
          <div>
            <h2 className="text-xl font-extrabold leading-tight">Hangar</h2>
            <div className="field-label">{a.name} · {SKINS[settings.skin].name}</div>
          </div>
        </div>
        <div className="scroll-y flex-1 px-4 py-4">
          <h3 className="field-label mb-2 uppercase tracking-wider">Aircraft</h3>
          <div className="grid gap-2">
            {AIRCRAFT_IDS.map((id) => {
              const d = AIRCRAFT[id], on = id === settings.aircraft;
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => onChange(id, settings.skin)}
                  className="btn h-auto flex-col items-stretch gap-1 px-3 py-2.5 text-left"
                  style={{ borderColor: on ? "var(--accent)" : undefined, background: on ? "color-mix(in srgb, var(--accent) 16%, var(--panel-2))" : undefined }}>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-base font-black">{d.name}</span>
                    <span className="field-label">{d.role}</span>
                  </span>
                  <span className="whitespace-normal text-xs font-normal opacity-80">{d.blurb}</span>
                  <span className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1">
                    {STAT_NAMES.map(([k, label]) => (
                      <span key={k} className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                        <span className="opacity-75">{label}</span><Bars n={d.stats[k]} />
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <h3 className="field-label mb-2 mt-5 uppercase tracking-wider">Paint</h3>
          <div className="grid grid-cols-3 gap-2">
            {SKIN_IDS.map((id) => {
              const s = SKINS[id], on = id === settings.skin;
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => onChange(settings.aircraft, id)}
                  className="btn h-auto flex-col gap-1 px-1.5 py-2 text-xs"
                  style={{ borderColor: on ? "var(--accent)" : undefined }}>
                  <span className="block h-8 w-full rounded-md" style={{ background: skinBackground(s), boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.25)" }} />
                  <span className="font-bold">{s.name}</span>
                </button>
              );
            })}
          </div>
          <p className="field-label mt-4 leading-relaxed">
            Everyone in your room sees your aircraft and paint; the wingtips and fin band wear your player colour. Heavier jets take less damage,
            lighter ones turn tighter, and enemy missiles take longer to lock onto the stealth fighter.
          </p>
        </div>
        <div className="border-t px-4 py-3" style={{ borderColor: "var(--border)" }}>
          <button type="button" className="btn btn-primary h-11 w-full" onClick={onBack}>✓ Fly the {a.name}</button>
        </div>
      </div>
    </div>
  );
}
