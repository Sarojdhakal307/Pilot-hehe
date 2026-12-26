"use client";

import type { Settings, Telemetry } from "@/game/types";
import { keyName } from "@/game/settings";

const DOT_PX = 16;

/**
 * Landing Challenge layer of the HUD: the approach panel, glide path and centreline scales, the
 * steering cue and the target speed. Static DOM rendered once; `bindLandingHud` returns the writer
 * the main HUD calls about 12 times a second (no React state per frame).
 */
export function LandingOverlay() {
  const dots = [-2, -1, 1, 2];
  return (
    <div data-l="root" style={{ display: "none" }}>
      {/* top-left: the approach */}
      <div className="hud-compact safe-t safe-l absolute left-0 top-0">
        <div className="hud-box grid min-w-[170px] gap-0.5 px-3 py-1.5 text-sm font-bold">
          <div data-l="name" className="hud-label" />
          <div data-l="dist" className="text-2xl font-black leading-7 tabular-nums" />
          <div data-l="phase" className="text-xs opacity-80" />
          <div className="flex justify-between gap-3 text-xs tabular-nums">
            <span data-l="time" />
            <span data-l="hoops" />
          </div>
        </div>
      </div>

      {/* glide path (right of centre) and centreline (below centre) scales */}
      <div data-l="ils">
        <div className="absolute left-1/2 top-1/2" style={{ transform: `translate(130px, -50%)` }}>
          <div className="relative h-[92px] w-[14px]">
            {dots.map((d) => (
              <span key={d} className="absolute left-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2" style={{ top: 46 + d * DOT_PX * 1.25, borderColor: "var(--hud)", opacity: 0.8 }} />
            ))}
            <span className="absolute left-0 top-1/2 h-[2px] w-full -translate-y-1/2" style={{ background: "var(--hud)" }} />
            <span data-l="gs" className="absolute left-1/2 top-1/2 h-[12px] w-[12px] rotate-45" style={{ marginLeft: -6, marginTop: -6, background: "#ff5cd6", boxShadow: "0 0 6px rgba(255,92,214,0.8)", willChange: "transform" }} />
          </div>
        </div>
        <div className="absolute left-1/2 top-1/2" style={{ transform: `translate(-50%, 118px)` }}>
          <div className="relative h-[14px] w-[92px]">
            {dots.map((d) => (
              <span key={d} className="absolute top-1/2 h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2" style={{ left: 46 + d * DOT_PX * 1.25, borderColor: "var(--hud)", opacity: 0.8 }} />
            ))}
            <span className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2" style={{ background: "var(--hud)" }} />
            <span data-l="loc" className="absolute left-1/2 top-1/2 h-[12px] w-[12px] rotate-45" style={{ marginLeft: -6, marginTop: -6, background: "#ff5cd6", boxShadow: "0 0 6px rgba(255,92,214,0.8)", willChange: "transform" }} />
          </div>
        </div>
        {/* steering cue */}
        <div data-l="steer" className="absolute left-1/2 top-[62px] -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-black tracking-wider"
          style={{ color: "#ff5cd6", background: "rgba(0,0,0,0.35)", textShadow: "0 1px 2px #000" }} />
      </div>

      {/* target speed and sink rate, above the bottom status line */}
      <div className="hud-compact safe-b absolute bottom-[26px] left-1/2 -translate-x-1/2">
        <div className="flex gap-3 whitespace-nowrap text-xs font-black tabular-nums" style={{ textShadow: "0 1px 2px #000" }}>
          <span data-l="spd" />
          <span data-l="sink" />
          <span data-l="flaps" style={{ color: "var(--good)" }} />
        </div>
      </div>

      {/* gear reminder */}
      <div data-l="gear" className="blink absolute left-1/2 top-[34%] -translate-x-1/2 rounded border-2 px-3 py-0.5 text-lg font-black"
        style={{ display: "none", color: "var(--gold)", borderColor: "var(--gold)", background: "rgba(0,0,0,0.4)" }} />
    </div>
  );
}

const PHASE: Record<string, string> = { approach: "Follow the hoops", final: "On final", rollout: "Brake: throttle to idle", done: "" };

export function bindLandingHud(el: HTMLElement): (tm: Telemetry, dt: number, s: Settings) => void {
  const q = <T extends HTMLElement = HTMLElement>(k: string) => el.querySelector<T>(`[data-l="${k}"]`)!;
  const n = {
    root: q("root"), name: q("name"), dist: q("dist"), phase: q("phase"), time: q("time"), hoops: q("hoops"),
    ils: q("ils"), flaps: q("flaps"), gs: q("gs"), loc: q("loc"), steer: q("steer"), spd: q("spd"), sink: q("sink"), gear: q("gear"),
  };
  let shown = false;
  let acc = 1;
  return (tm, dt, s) => {
    const L = tm.landing;
    const on = !!L;
    if (on !== shown) { n.root.style.display = on ? "" : "none"; shown = on; }
    if (!L) return;
    // touch layouts keep a row of quick buttons under the heading tape
    if (n.steer.dataset.top !== el.dataset.touch) { n.steer.dataset.top = el.dataset.touch; n.steer.style.top = el.dataset.touch === "1" ? "118px" : ""; }
    const mph = s.units.speed === "mph", ft = s.units.alt === "ft";
    // the diamonds move every frame; they show where the path is, so above the path puts it below
    const guide = L.guidance && L.phase !== "rollout" && L.phase !== "done";
    if (guide) {
      n.gs.style.transform = `translateY(${L.glideDots * DOT_PX * 1.25}px) rotate(45deg)`;
      n.loc.style.transform = `translateX(${-L.locDots * DOT_PX * 1.25}px) rotate(45deg)`;
    }
    acc += dt;
    if (acc < 0.08) return;
    acc = 0;
    n.ils.style.display = guide ? "" : "none";
    n.name.textContent = `${L.name} · ${L.difficulty}`;
    const d = L.toAim;
    n.dist.textContent = L.phase === "rollout" || L.phase === "done" ? "Touchdown"
      : ft ? `${(d / 1852).toFixed(1)} nm` : d < 1000 ? `${Math.round(d)} m` : `${(d / 1000).toFixed(1)} km`;
    n.phase.textContent = L.phase === "approach" && !L.guidance ? "Fly the approach" : PHASE[L.phase] ?? "";
    if (L.timeLeft >= 0) {
      const m = Math.floor(L.timeLeft / 60), sec = Math.floor(L.timeLeft % 60);
      n.time.textContent = `${m}:${sec.toString().padStart(2, "0")}`;
      n.time.style.color = L.timeLeft < 30 ? "var(--warn)" : "";
    } else n.time.textContent = "";
    n.hoops.textContent = L.hoopsTotal > 0 ? `Hoops ${L.hoops}/${L.hoopsTotal}` : "";
    if (guide) {
      const a = Math.abs(L.steer);
      n.steer.textContent = a < 4 ? "▲ ON PATH" : `${L.steer < 0 ? "◀" : ""} TURN ${Math.round(a)}° ${L.steer > 0 ? "▶" : ""}`;
    }
    const air = L.phase === "approach" || L.phase === "final";
    if (air) {
      const ref = L.refKmh, cur = tm.speed;
      const show = (v: number) => Math.round(mph ? v * 0.621371 : v);
      const diff = cur - ref;
      n.spd.textContent = `TGT ${show(ref)} ${mph ? "MPH" : "KM/H"}${Math.abs(diff) > 15 ? (diff > 0 ? " · FAST" : " · SLOW") : ""}`;
      n.spd.style.color = Math.abs(diff) > 30 ? "var(--warn)" : Math.abs(diff) > 15 ? "var(--gold)" : "var(--good)";
      const sk = L.sink;
      n.sink.textContent = ft ? `SINK ${Math.round(sk * 196.85)} FPM` : `SINK ${sk.toFixed(1)} M/S`;
      n.sink.style.color = L.phase === "final" && tm.agl < 60 && sk > 3 ? "var(--warn)" : "";
    } else {
      n.spd.textContent = "";
      n.sink.textContent = "";
    }
    n.flaps.textContent = air && tm.gearDown ? "FLAPS" : "";
    n.gear.textContent = `GEAR DOWN · ${el.dataset.touch === "1" ? "GEAR" : keyName(s.bindings.gear[0] ?? "KeyG")}`;
    n.gear.style.display = air && !tm.gearDown && (L.phase === "final" || L.toAim < 3500) ? "block" : "none";
  };
}
