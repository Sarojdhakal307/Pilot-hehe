"use client";

import { useEffect, useRef, useState } from "react";
import type { Engine } from "@/game/engine";
import type { Settings, Telemetry } from "@/game/types";
import { PLACES, NEPAL_OUTLINE } from "@/game/himals/himals";
import { t } from "../i18n";
import { drawBigMap } from "../hud/mapDraw";
import { keyName } from "./SettingsScreen";
import { Icon } from "./icons";

interface Step {
  title: string;
  key: string;
  touch: string;
  done: (tm: Telemetry, mem: { abTime: number; lowTime: number }) => boolean;
}

/** Interactive first-flight tutorial: each step waits until the player actually does it. */
export function Tutorial({ engine, settings, isTouch, onDone }: { engine: Engine; settings: Settings; isTouch: boolean; onDone: (skipped?: boolean) => void }) {
  const [step, setStep] = useState(0);
  const [celebrate, setCelebrate] = useState(false);
  const b = settings.bindings;
  const k = (a: keyof typeof b) => b[a].slice(0, 1).map(keyName).join("");
  const steps: Step[] = [
    { title: "Throttle up", key: `Hold ${k("throttleUp")} until the throttle bar is above 70%.`, touch: "Slide the throttle (left thumb) up above 70%.", done: (tm) => tm.throttle > 0.7 },
    { title: "Take off", key: `At about 260 km/h, gently hold ${k("pitchUp")} to lift the nose.`, touch: "At about 260 km/h, gently pull the joystick down to lift the nose.", done: (tm) => !tm.onGround && tm.agl > 40 },
    { title: "Bank", key: `Roll with ${k("rollLeft")} / ${k("rollRight")} past 35°.`, touch: "Push the joystick left or right to roll past 35°.", done: (tm) => Math.abs(tm.roll) > 35 },
    { title: "Pitch", key: `Level the wings, then raise or lower the nose with ${k("pitchUp")} / ${k("pitchDown")}.`, touch: "Level the wings, then pull or push the joystick to raise or lower the nose.", done: (tm) => Math.abs(tm.pitch) > 12 && Math.abs(tm.roll) < 30 },
    { title: "Afterburner", key: `Hold ${k("afterburner")} for 2 seconds. Feel the kick!`, touch: "Hold the AB button for 2 seconds.", done: (_tm, m) => m.abTime > 2 },
    { title: "Fly low", key: "Stay below 300 m above the ground for 5 seconds. That's ×5 points!", touch: "Stay below 300 m above the ground for 5 seconds. That's ×5 points!", done: (tm, m) => m.lowTime > 5 },
    { title: "Find a himal", key: "Follow the arrow under the minimap to the nearest himal and fly past it.", touch: "Follow the arrow under the minimap to the nearest himal and fly past it.", done: (tm) => tm.visited > 0 },
  ];
  const stepRef = useRef(0);
  useEffect(() => {
    const mem = { abTime: 0, lowTime: 0 };
    const id = window.setInterval(() => {
      const tm = engine.telemetry;
      mem.abTime = tm.afterburner ? mem.abTime + 0.2 : 0;
      mem.lowTime = !tm.onGround && tm.agl < 300 ? mem.lowTime + 0.2 : 0;
      const i = stepRef.current;
      if (i < steps.length && steps[i].done(tm, mem)) {
        stepRef.current = i + 1;
        engine.audio.bonus();
        setStep(i + 1);
        setCelebrate(true);
        window.setTimeout(() => setCelebrate(false), 900);
        if (i + 1 >= steps.length) window.setTimeout(onDone, 2500);
      }
    }, 200);
    return () => clearInterval(id);
    // steps are derived from bindings, which can't change mid-flight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, onDone]);

  const s = steps[Math.min(step, steps.length - 1)];
  const finished = step >= steps.length;
  return (
    <div className="pointer-events-none absolute left-1/2 top-[13%] z-20 w-[min(92vw,460px)] -translate-x-1/2">
      <div className="panel pointer-events-auto px-4 py-3" style={{ borderColor: celebrate ? "var(--good)" : undefined }}>
        <div className="mb-1 flex items-center justify-between text-xs font-bold uppercase tracking-wider" style={{ color: "var(--muted)" }}>
          <span>Tutorial {Math.min(step + 1, steps.length)}/{steps.length}</span>
          <button type="button" className="pointer-events-auto -my-2 inline-flex min-h-[40px] items-center gap-1 rounded px-2 hover:underline" onClick={() => onDone(true)}>{t("skip", settings.language)} <Icon name="close" size={14} /></button>
        </div>
        {finished ? (
          <p className="font-bold" style={{ color: "var(--good)" }}>Great flying! You&apos;re ready. Explore Nepal and chase a high score.</p>
        ) : (
          <>
            <p className="text-lg font-extrabold">{celebrate ? "✓ " : ""}{s.title}</p>
            <p className="text-sm">{isTouch ? s.touch : s.key}</p>
          </>
        )}
        <div className="mt-2 flex gap-1">
          {steps.map((_, i) => <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < step ? "var(--good)" : "var(--panel-2)" }} />)}
        </div>
      </div>
    </div>
  );
}

/** Full-screen north-up map (M). */
export function BigMap({ engine, settings, onClose }: { engine: Engine; settings: Settings; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fighting = !!engine.telemetry.combat?.active;
  // in combat the map opens on the battle area (everyone in it), with a button for the whole country
  const [battleView, setBattleView] = useState(fighting);
  useEffect(() => {
    const c = canvas.current!;
    const img = engine.createMapImage(1100);
    const hf = engine.hf;
    if (!img || !hf) return;
    const outline = NEPAL_OUTLINE.map(([lon, lat]) => hf.projection.toWorld(lon, lat));
    const names = PLACES.map((p) => (settings.language === "ne" ? p.nameNe : p.name));
    const good = getComputedStyle(c).getPropertyValue("--good").trim() || "#3ddc84";
    let raf = 0, last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 200) return;
      last = now;
      const r = c.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (c.width !== Math.round(r.width * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
      const ctx = c.getContext("2d")!;
      const tm = engine.telemetry, contacts = engine.mapContacts();
      let view: { minX: number; minZ: number; maxX: number; maxZ: number } | undefined;
      if (battleView) {
        let r = 20000;
        for (const k of contacts) if (k.kind !== "missile") r = Math.max(r, Math.hypot(k.x - tm.x, k.z - tm.z) * 1.15 + 3000);
        r = Math.min(r, 90000);
        view = { minX: tm.x - r, maxX: tm.x + r, minZ: tm.z - r, maxZ: tm.z + r };
      }
      drawBigMap(ctx, img, engine.places, engine.visited, outline, tm.x, tm.z, tm.heading, names, good, contacts, view);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [engine, settings.language, battleView]);
  return (
    <div className="absolute inset-0 z-30 flex flex-col bg-black/70 p-3 safe-t safe-b safe-l safe-r fade-in" onClick={onClose} role="dialog" aria-label={t("map", settings.language)}>
      <div className="mb-2 flex items-center justify-between text-white">
        <h2 className="text-lg font-extrabold">{t("map", settings.language)} — {battleView ? "Battle area" : "Nepal"}</h2>
        <div className="flex gap-2">
          {fighting && (
            <button type="button" className="btn min-h-0 py-1.5 text-sm" onClick={(e) => { e.stopPropagation(); setBattleView((b) => !b); }}>
              {battleView ? "Show all of Nepal" : "Zoom to battle"}
            </button>
          )}
          <button type="button" data-back className="btn h-10 w-10 min-h-0 px-0" onClick={onClose} aria-label="Close map"><Icon name="close" size={18} /></button>
        </div>
      </div>
      <canvas ref={canvas} className="min-h-0 w-full flex-1 rounded-xl" />
      <p className="mt-1 text-center text-xs text-white/70">
        ▲ himal · ● landmark · ✓ visited · dashed line: approximate Nepal border
        {engine.mapContacts().some((c) => c.kind === "traffic") && <> · <b style={{ color: "#b9d3e4" }}>➤ {engine.liveAircraft === "live" ? "live aircraft" : "simulated traffic"}</b></>}
        {engine.mapContacts().some((c) => c.kind !== "traffic") && <> · <b style={{ color: "#5fb8ff" }}>➤ friend</b> · <b style={{ color: "#ff4a3d" }}>➤ enemy</b> · <b style={{ color: "#ff2bd6" }}>➤ leader</b> · <b style={{ color: "#ffa31a" }}>● missile</b></>}
      </p>
    </div>
  );
}

export interface ToastItem { id: number; text: string; kind: "hint" | "himal" | "info" }

export function Toasts({ items }: { items: ToastItem[] }) {
  return (
    <div className="pointer-events-none absolute left-1/2 top-[64%] z-40 flex w-[min(92vw,520px)] -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      {items.map((it) => (
        <div key={it.id} className="toast panel px-4 py-2 text-center text-sm font-semibold"
          style={{ borderColor: it.kind === "himal" ? "var(--gold)" : undefined }}>
          {it.kind !== "info" && <Icon name={it.kind === "hint" ? "headset" : "peak"} size={16} className="mr-1.5 inline-block align-[-3px]" style={{ color: it.kind === "himal" ? "var(--gold)" : "var(--muted)" }} />}{it.text}
        </div>
      ))}
    </div>
  );
}

export function RotateOverlay({ lang, onPortrait }: { lang: Settings["language"]; onPortrait: () => void }) {
  return (
    <div className="absolute inset-0 z-[60] flex flex-col items-center justify-center gap-4 p-6 text-center text-white" style={{ background: "#0b1430" }}>
      <div style={{ animation: "spin 2.4s ease-in-out infinite" }} aria-hidden><Icon name="device" size={64} /></div>
      <style>{"@keyframes spin{0%,20%{transform:rotate(0)}50%,80%{transform:rotate(-90deg)}100%{transform:rotate(0)}}"}</style>
      <h2 className="text-2xl font-black">{t("rotate", lang)}</h2>
      <p className="text-white/75">{t("rotateDesc", lang)}</p>
      <button type="button" className="btn" onClick={onPortrait}>{t("playPortrait", lang)}</button>
    </div>
  );
}
