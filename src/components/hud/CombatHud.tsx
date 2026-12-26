"use client";

import type { Engine } from "@/game/engine";
import type { Settings, Telemetry } from "@/game/types";
import { GUN, JET_HP, FLARES } from "@/game/combat/weapons";
import { keyName } from "@/game/settings";

const MARKERS = 20;
const SHOTS = 6;

/**
 * Combat, crew and formation layers of the HUD. Static DOM rendered once; `bindCombatHud` returns
 * the per-frame writer the main HUD calls (no React state per frame).
 */
export function CombatOverlay() {
  return (
    <div data-c="root" style={{ display: "none" }}>
      {/* damage edge and missile warning glow */}
      <div data-c="dmg" className="absolute inset-0" style={{ opacity: 0, boxShadow: "inset 0 0 120px 40px rgba(220,30,20,0.85)" }} />
      <div data-c="mwglow" className="absolute inset-0" style={{ opacity: 0, boxShadow: "inset 0 0 90px 10px rgba(255,140,20,0.7)" }} />

      {/* target boxes */}
      <div>
        {Array.from({ length: MARKERS }, (_, i) => (
          <div key={i} data-mk={i} className="absolute left-0 top-0" style={{ display: "none", willChange: "transform" }}>
            <div data-box className="mx-auto h-8 w-8 border-2 transition-[border-radius,transform] duration-200" />
            <div data-hp className="mx-auto mt-0.5 h-[3px] w-8 overflow-hidden rounded bg-black/50"><div className="h-full" /></div>
            <div data-name className="mt-0.5 whitespace-nowrap text-center text-[10px] font-black" style={{ textShadow: "0 1px 2px #000" }} />
          </div>
        ))}
      </div>

      {/* our missiles in flight: a diamond on each, with seconds to impact */}
      <div>
        {Array.from({ length: SHOTS }, (_, i) => (
          <div key={i} data-shot={i} className="absolute left-0 top-0" style={{ display: "none", willChange: "transform" }}>
            <div className="mx-auto h-3 w-3 rotate-45 border-2" style={{ borderColor: "#ffd24a", boxShadow: "0 0 8px #ffb020" }} />
            <div data-t className="mt-0.5 whitespace-nowrap text-center text-[10px] font-black tabular-nums" style={{ color: "#ffd24a", textShadow: "0 1px 2px #000" }} />
          </div>
        ))}
      </div>

      {/* gun: boresight cross and lead-computing pipper */}
      <div data-c="bore" className="absolute left-0 top-0" style={{ display: "none" }}>
        <svg width="34" height="34" viewBox="-17 -17 34 34" className="-translate-x-1/2 -translate-y-1/2" style={{ overflow: "visible" }}>
          <path d="M-14 0 H-5 M5 0 H14 M0 -14 V-5 M0 5 V14" stroke="var(--hud)" strokeWidth="2" fill="none" />
        </svg>
      </div>
      <div data-c="pipper" className="absolute left-0 top-0" style={{ display: "none" }}>
        <svg width="44" height="44" viewBox="-22 -22 44 44" className="-translate-x-1/2 -translate-y-1/2" style={{ overflow: "visible" }}>
          <circle r="18" stroke="var(--hud)" strokeWidth="2" fill="none" />
          <circle r="2.5" fill="var(--hud)" />
        </svg>
      </div>
      <div data-c="hitmk" className="absolute left-1/2 top-1/2" style={{ opacity: 0 }}>
        <svg width="40" height="40" viewBox="-20 -20 40 40" className="-translate-x-1/2 -translate-y-1/2">
          <path d="M-14 -14 L-6 -6 M14 -14 L6 -6 M-14 14 L-6 6 M14 14 L6 6" stroke="#fff" strokeWidth="3" />
        </svg>
      </div>

      {/* battle status: wave and bandits left, team score */}
      <div data-c="status" className="absolute left-1/2 top-[86px] -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-[11px] font-black tracking-widest"
        style={{ color: "var(--hud)", background: "rgba(0,0,0,0.35)", textShadow: "0 1px 2px #000" }} />

      {/* lock status */}
      <div className="absolute left-1/2 top-[63%] -translate-x-1/2 text-center" style={{ textShadow: "0 1px 3px #000" }}>
        <div data-c="lock" className="text-sm font-black tracking-widest" />
        <div data-c="lockbar" className="mx-auto mt-1 h-1 w-28 overflow-hidden rounded bg-black/50" style={{ display: "none" }}>
          <div className="h-full" style={{ background: "var(--gold)" }} />
        </div>
        <div data-c="tracks" className="mt-1 grid gap-0.5 text-[11px] font-black tabular-nums" style={{ color: "#ffd24a" }} />
      </div>

      {/* missile warning */}
      <div data-c="mw" className="absolute left-1/2 top-[13%] -translate-x-1/2 text-center" style={{ display: "none" }}>
        <div className="blink rounded border-2 px-3 py-0.5 text-xl font-black" style={{ color: "#ff8a1a", borderColor: "#ff8a1a", background: "rgba(0,0,0,0.4)" }}>MISSILE</div>
      </div>
      <div data-c="mwarrow" className="absolute left-1/2 top-1/2 h-0 w-0" style={{ display: "none" }}>
        <div className="absolute -left-[12px] -top-[150px] h-0 w-0" style={{ borderLeft: "12px solid transparent", borderRight: "12px solid transparent", borderBottom: "20px solid #ff8a1a", filter: "drop-shadow(0 0 6px #ff8a1a)" }} />
      </div>

      {/* bottom-left stores panel */}
      <div className="hud-compact safe-b safe-l absolute bottom-0 left-0" data-c="stores">
        <div className="hud-box grid min-w-[178px] gap-1 px-3 py-2 text-xs font-bold">
          <div className="flex items-center justify-between gap-2">
            <span className="hud-label">HULL</span>
            <span data-c="hptext" className="tabular-nums" />
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-black/50"><div data-c="hpbar" className="h-full transition-[width] duration-200" /></div>
          <div className="mt-1 flex justify-between gap-3">
            <span>GUN <span data-c="ammo" className="tabular-nums" /></span>
            <span>MSL <span data-c="msl" className="tabular-nums" /></span>
            <span>FLR <span data-c="flr" className="tabular-nums" /></span>
          </div>
          <div data-c="seat" className="text-[10px] opacity-80" />
        </div>
      </div>

      {/* shot down */}
      <div data-c="dead" className="absolute inset-0 grid place-items-center" style={{ display: "none", background: "radial-gradient(ellipse at center, rgba(40,0,0,0.25), rgba(0,0,0,0.65))" }}>
        <div className="text-center">
          <div className="text-4xl font-black tracking-widest" style={{ color: "var(--warn)", textShadow: "0 2px 10px #000" }}>SHOT DOWN</div>
          <div data-c="deadin" className="mt-2 text-lg font-bold text-white" />
        </div>
      </div>

      {/* battle countdown */}
      <div data-c="count" className="race-count absolute left-1/2 top-[30%] -translate-x-1/2 text-7xl font-black sm:text-8xl" style={{ display: "none", color: "var(--gold)", textShadow: "0 4px 18px rgba(0,0,0,0.6)" }} />
    </div>
  );
}

/** Crew and formation status (shown in any online mode). */
export function CrewOverlay() {
  return (
    <>
      <div data-c="crew" className="hud-compact safe-t absolute left-1/2 top-[52px] -translate-x-1/2" style={{ display: "none" }}>
        <div className="hud-box flex items-center gap-2 px-3 py-1 text-xs font-bold">
          <span data-c="crewpilot" />
          <span className="opacity-50">|</span>
          <span data-c="crewwso" />
          <span data-c="crewreq" className="blink rounded px-1.5" style={{ display: "none", background: "var(--gold)", color: "#1a1200" }}>SWAP? Y</span>
        </div>
      </div>
      <div data-c="form" className="hud-compact absolute bottom-[18%] left-1/2 -translate-x-1/2" style={{ display: "none" }}>
        <div className="hud-box flex items-center gap-2 px-3 py-1 text-xs font-bold">
          <span data-c="formdot" className="inline-block h-2.5 w-2.5 rounded-full transition-colors duration-300" />
          <span data-c="formtext" />
        </div>
      </div>
    </>
  );
}

const SLOT_NAME = ["", "RIGHT WING", "LEFT WING", "FAR RIGHT", "FAR LEFT"];

export function bindCombatHud(el: HTMLElement, engine: Engine): (tm: Telemetry, dt: number, s: Settings) => void {
  const c = <T extends HTMLElement = HTMLElement>(k: string) => el.querySelector<T>(`[data-c="${k}"]`)!;
  const n = {
    root: c("root"), dmg: c("dmg"), mwglow: c("mwglow"), bore: c("bore"), pipper: c("pipper"), hitmk: c("hitmk"), lock: c("lock"), status: c("status"),
    lockbar: c("lockbar"), lockfill: el.querySelector<HTMLElement>('[data-c="lockbar"] > div')!, tracks: c("tracks"),
    mw: c("mw"), mwarrow: c("mwarrow"), hptext: c("hptext"), hpbar: c("hpbar"), ammo: c("ammo"), msl: c("msl"), flr: c("flr"),
    seat: c("seat"), dead: c("dead"), deadin: c("deadin"), count: c("count"),
    crew: c("crew"), crewpilot: c("crewpilot"), crewwso: c("crewwso"), crewreq: c("crewreq"),
    form: c("form"), formdot: c("formdot"), formtext: c("formtext"),
  };
  const mks = Array.from(el.querySelectorAll<HTMLElement>("[data-mk]")).map((m) => ({
    el: m, box: m.querySelector<HTMLElement>("[data-box]")!, hp: m.querySelector<HTMLElement>("[data-hp] > div")!,
    name: m.querySelector<HTMLElement>("[data-name]")!, id: -2, key: "",
  }));
  const shots = Array.from(el.querySelectorAll<HTMLElement>("[data-shot]")).map((m) => ({ el: m, t: m.querySelector<HTMLElement>("[data-t]")! }));
  let textAcc = 1;
  let shown = false;

  return (tm, dt, s) => {
    textAcc += dt;
    const text = textAcc >= 0.08;
    if (text) textAcc = 0;
    const ct = tm.combat;
    const on = !!ct && ct.active;
    if (on !== shown) { n.root.style.display = on ? "" : "none"; shown = on; }

    // crew & formation (any mode)
    if (text) {
      const crew = tm.crew;
      n.crew.style.display = crew ? "" : "none";
      if (crew) {
        n.crewpilot.textContent = `✈ ${crew.pilot}${crew.flying ? " (you)" : ""}`;
        n.crewwso.textContent = `◎ ${crew.wso}${crew.weapons ? " (you)" : ""}`;
        n.crewreq.style.display = crew.request ? "" : "none";
      }
      const f = tm.formation;
      n.form.style.display = f ? "" : "none";
      if (f) {
        const ft = s.units.alt === "ft";
        const d = ft ? `${Math.round(f.dist * 3.281)} ft` : `${Math.round(f.dist)} m`;
        n.formtext.textContent = f.locked ? `LOCKED ON ${f.leader.toUpperCase()} · ${SLOT_NAME[f.pos] ?? ""}` : `JOINING ${f.leader.toUpperCase()} · ${d}`;
        n.formdot.style.background = f.locked ? "var(--good)" : "var(--gold)";
      }
    }
    if (!ct || !on) return;

    // every frame: target boxes, pipper, effects
    const ms = engine.combatMarkers;
    for (let i = 0; i < mks.length; i++) {
      const m = ms[i], v = mks[i];
      if (!m || m.id < 0) { if (v.el.style.display !== "none") v.el.style.display = "none"; v.id = -2; continue; }
      v.el.style.display = "";
      v.el.style.transform = `translate3d(${m.x | 0}px, ${m.y | 0}px, 0) translate(-50%, -16px)`;
      const color = m.kind === "friend" ? "#5fb8ff" : "#ff4a3d";
      const key = `${m.kind}${m.target ? 1 : 0}${m.locked ? 1 : 0}${m.visible ? 1 : 0}`;
      if (v.key !== key) {
        v.key = key;
        v.box.style.borderColor = color;
        v.box.style.borderRadius = m.kind === "friend" ? "50%" : m.locked ? "2px" : "0";
        v.box.style.transform = m.locked ? "rotate(45deg) scale(0.9)" : m.target ? "scale(1.15)" : m.visible ? "scale(0.85)" : "scale(0.55)";
        v.box.style.boxShadow = m.locked ? `0 0 12px ${color}` : "none";
        v.box.style.background = m.locked ? "rgba(255,60,40,0.15)" : "transparent";
        v.hp.style.background = color;
        v.name.style.color = color;
      }
      v.hp.style.width = `${Math.round(m.hp * 100)}%`;
      if (text || v.id !== m.id) {
        v.id = m.id;
        const d = m.dist < 1000 ? `${Math.round(m.dist)} m` : `${(m.dist / 1000).toFixed(1)} km`;
        v.name.textContent = m.target || m.dist < 4000 ? `${m.name} · ${d}` : d;
      }
    }
    for (let i = 0; i < shots.length; i++) {
      const sh = ct.shots[i], v = shots[i];
      if (!sh || !sh.visible) { if (v.el.style.display !== "none") v.el.style.display = "none"; continue; }
      v.el.style.display = "";
      v.el.style.transform = `translate3d(${sh.x | 0}px, ${sh.y | 0}px, 0) translate(-50%, -6px)`;
      if (text) v.t.textContent = `${Math.max(0, sh.tti).toFixed(1)}s`;
    }
    const seeking = ct.weapons && ct.alive && ct.lock === "seek";
    n.lockbar.style.display = seeking ? "" : "none";
    if (seeking) n.lockfill.style.width = `${Math.round(Math.min(1, ct.lockProgress) * 100)}%`;
    const b = ct.bore, p = ct.pipper;
    n.bore.style.display = b.visible && ct.weapons && ct.alive ? "" : "none";
    if (b.visible) n.bore.style.transform = `translate3d(${b.x | 0}px, ${b.y | 0}px, 0)`;
    n.pipper.style.display = p.visible && ct.weapons && ct.alive ? "" : "none";
    if (p.visible) n.pipper.style.transform = `translate3d(${p.x | 0}px, ${p.y | 0}px, 0)`;
    n.hitmk.style.opacity = String(ct.hitMarker);
    n.dmg.style.opacity = String(Math.max(ct.damage * 0.8, ct.alive ? (1 - ct.hp / JET_HP) * 0.25 : 0));
    n.mwglow.style.opacity = String(ct.warning > 0 ? 0.25 + ct.warning * 0.6 * (0.5 + 0.5 * Math.sin(performance.now() / (60 + 200 * (1 - ct.warning)))) : 0);
    n.mw.style.display = ct.warning > 0 && ct.alive ? "" : "none";
    n.mwarrow.style.display = ct.warning > 0 && ct.alive ? "" : "none";
    if (ct.warning > 0) n.mwarrow.style.transform = `rotate(${ct.warnBearing}deg)`;
    const cd = engine.battleCountdown;
    n.count.style.display = cd > 0 ? "" : "none";
    if (cd > 0 && text) n.count.textContent = cd > 3.2 ? "STAND BY" : String(Math.ceil(cd));

    if (!text) return;
    const hp = Math.max(0, Math.round(ct.hp));
    n.hptext.textContent = `${hp}%`;
    n.hpbar.style.width = `${(hp / JET_HP) * 100}%`;
    n.hpbar.style.background = hp > 60 ? "var(--good)" : hp > 30 ? "var(--gold)" : "var(--warn)";
    n.ammo.textContent = String(ct.ammo);
    n.ammo.style.color = ct.ammo < GUN.ammo * 0.15 ? "var(--warn)" : "";
    n.msl.textContent = ct.missileLoad ? `${ct.missiles}/${ct.missileLoad}` : "—";
    n.flr.textContent = `${ct.flares}/${FLARES.count}`;
    n.seat.textContent = ct.weapons ? "WEAPONS: YOU" : "WEAPONS: CREW";
    n.dead.style.display = ct.alive ? "none" : "grid";
    if (!ct.alive) n.deadin.textContent = ct.respawnIn > 0 ? `Back in the fight in ${ct.respawnIn.toFixed(1)} s` : "Respawning…";
    if (n.status.textContent !== ct.status) { n.status.textContent = ct.status; n.status.style.display = ct.status ? "" : "none"; }
    const fireKey = keyName(s.bindings.missile[0] ?? "KeyK");
    const canFire = ct.missiles > 0;
    if (!ct.weapons) n.lock.textContent = "";
    else if (ct.gunSolution) { n.lock.textContent = `▸ SHOOT ◂ ${ct.lock === "locked" && canFire ? `· LOCKED, ${fireKey} FIRES` : ""}`; n.lock.style.color = "var(--good)"; }
    else if (ct.lock === "locked") { n.lock.textContent = canFire ? `◆ LOCKED ${ct.targetName.toUpperCase()} · PRESS ${fireKey} TO FIRE` : `◆ LOCKED ${ct.targetName.toUpperCase()} · NO MISSILES`; n.lock.style.color = "var(--warn)"; }
    else if (ct.lock === "seek") { n.lock.textContent = `LOCKING ${ct.targetName.toUpperCase()}… HOLD IT IN THE BOX`; n.lock.style.color = "var(--gold)"; }
    else if (ct.targetName) { n.lock.textContent = `TGT ${ct.targetName.toUpperCase()} · ${(ct.targetDist / 1000).toFixed(1)} km`; n.lock.style.color = "var(--hud)"; }
    else n.lock.textContent = "";
    const tracks = ct.shots.map((sh) => `MSL → ${sh.target.toUpperCase()} · ${(sh.dist / 1000).toFixed(1)} km · ${Math.max(0, sh.tti).toFixed(1)}s`).join("\n");
    if (n.tracks.textContent !== tracks) { n.tracks.textContent = tracks; n.tracks.style.whiteSpace = "pre"; }
  };
}
