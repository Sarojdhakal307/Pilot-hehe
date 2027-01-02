"use client";

import { useEffect, useRef } from "react";
import type { Engine, HudSink, ScreenFx } from "@/game/engine";
import type { Settings, Telemetry } from "@/game/types";
import { PLACES, HIMALS } from "@/game/himals/himals";
import { t } from "../i18n";
import { drawMinimap, type MapImage } from "./mapDraw";
import { CombatOverlay, CrewOverlay, bindCombatHud } from "./CombatHud";
import { LandingOverlay, bindLandingHud } from "./LandingHud";
import { ChallengeOverlay, bindChallengeHud } from "./ChallengeHud";
import { Icon } from "../ui/icons";

interface Props {
  engine: Engine;
  settings: Settings;
  dimmed: boolean;
  showButtons: boolean;
  onButton: (a: "pause" | "view" | "theme" | "map") => void;
}

const TAPE_PX = 3; // pixels per degree
const TAPE_W = 260;
const COMPASS_LABEL: Record<number, string> = { 0: "N", 90: "E", 180: "S", 270: "W", 360: "N", 450: "E", 540: "S", [-90]: "W", [-180]: "S" };

/**
 * Heads-up display. The DOM is rendered once by React; afterwards the engine pushes telemetry
 * into it every frame through direct writes (text at ~12 Hz, transforms every frame).
 */
export function Hud({ engine, settings, dimmed, showButtons, onButton }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings);
  useEffect(() => { settingsRef.current = settings; }, [settings]);

  useEffect(() => {
    const el = root.current!;
    const q = <T extends HTMLElement = HTMLElement>(k: string) => el.querySelector<T>(`[data-k="${k}"]`)!;
    const n = {
      score: q("score"), mult: q("mult"), combo: q("combo"), timer: q("timer"), tape: q("tape"), hdg: q("hdg"),
      speed: q("speed"), spdUnit: q("spdunit"), mach: q("mach"), thr: q("thr"), ab: q("ab"), agl: q("agl"), aglUnit: q("aglunit"),
      msl: q("msl"), g: q("g"), pullup: q("pullup"), stall: q("stall"), bounds: q("bounds"), gear: q("gear"), himals: q("himals"),
      nearest: q("nearest"), fps: q("fps"), popups: q("popups"), vignette: q("vignette"), gtunnel: q("gtunnel"), redout: q("redout"),
      flash: q("flash"), flare: q("flare"), cockpit: q("cockpit"), horizon: q<HTMLCanvasElement>("horizon"),
      minimap: q<HTMLCanvasElement>("minimap"),
      scorebox: q("scorebox"), race: q("race"), rpos: q("rpos"), rlap: q("rlap"), rgate: q("rgate"), rtime: q("rtime"),
      rcount: q("rcount"), rspawn: q("rspawn"), gatemk: q("gatemk"), gatedist: q("gatedist"), gatearrow: q("gatearrow"),
    };
    const tagEls = Array.from(el.querySelectorAll<HTMLElement>("[data-tag]"));
    let lastCount = -1;
    const labels = Array.from(el.querySelectorAll<HTMLElement>("[data-label]"));
    const labelText = labels.map((l) => l.querySelector<HTMLElement>("[data-lt]")!);
    const labelSize = new Float32Array(labels.length * 2);
    const order = new Int32Array(labels.length);
    const placed = new Float32Array(labels.length * 4);
    // HUD panels and touch controls that place labels must not cover (minimap, score, speed, altitude,
    // quick buttons…), re-measured 4x/s; the touch layer lives outside the HUD, so look in the document
    const obstacles = new Float32Array(64 * 4);
    let obstacleCount = 0;
    const aglBox = n.agl.closest<HTMLElement>(".hud-box");
    const measurePanels = () => {
      const base = el.getBoundingClientRect();
      obstacleCount = 0;
      // the nearest-landmark line under the minimap gives way when big text or a short screen would
      // run it into the altitude box (the labels and the minimap already show the same place)
      if (aglBox) {
        const a = n.nearest.getBoundingClientRect(), b = aglBox.getBoundingClientRect();
        const clash = a.height > 0 && a.bottom > b.top - 2 && a.top < b.bottom && a.right > b.left && a.left < b.right;
        n.nearest.style.visibility = clash ? "hidden" : "";
      }
      const panels = [...Array.from(el.querySelectorAll<HTMLElement>(".hud-compact")), ...Array.from(document.querySelectorAll<HTMLElement>("[data-hud-panel]"))];
      for (const pnl of panels) {
        if (pnl.offsetParent === null) continue; // hidden
        for (const child of Array.from(pnl.children) as HTMLElement[]) {
          if (child.style.visibility === "hidden") continue;
          const r = child.getBoundingClientRect();
          if (r.width < 4 || r.height < 4 || child.offsetParent === null || child.textContent === "" && child.tagName !== "CANVAS" && !child.querySelector("canvas")) continue;
          if (obstacleCount * 4 + 4 > obstacles.length) break;
          obstacles[obstacleCount * 4] = r.left - base.left; obstacles[obstacleCount * 4 + 1] = r.top - base.top;
          obstacles[obstacleCount * 4 + 2] = r.right - base.left; obstacles[obstacleCount * 4 + 3] = r.bottom - base.top;
          obstacleCount++;
        }
      }
    };
    const flareDots = Array.from(n.flare.children) as HTMLElement[];
    const mm = n.minimap.getContext("2d")!;
    const hz = n.horizon.getContext("2d")!;
    const mapImg: MapImage | null = engine.createMapImage(560);
    const css = getComputedStyle(el);
    let hudColor = css.getPropertyValue("--hud").trim() || "#5dff9b";
    let goodColor = css.getPropertyValue("--good").trim() || "#3ddc84";
    let textAcc = 1, mapAcc = 1, labelAcc = 1, colorAcc = 0;
    const combatHud = bindCombatHud(el, engine);
    const landingHud = bindLandingHud(el);
    const challengeHud = bindChallengeHud(el);

    const sink: HudSink = {
      update(tm: Telemetry, L: Float32Array, fx: ScreenFx, dt: number) {
        const s = settingsRef.current;
        const mph = s.units.speed === "mph", ft = s.units.alt === "ft";
        textAcc += dt; mapAcc += dt; labelAcc += dt; colorAcc += dt;
        if (colorAcc > 1) {
          colorAcc = 0;
          const c = getComputedStyle(el);
          hudColor = c.getPropertyValue("--hud").trim() || hudColor;
          goodColor = c.getPropertyValue("--good").trim() || goodColor;
        }

        combatHud(tm, dt, s);
        landingHud(tm, dt, s);
        challengeHud(tm, dt, s);
        // every frame: transforms
        const hdg = tm.heading;
        n.tape.style.transform = `translateX(${-(hdg + 180) * TAPE_PX + TAPE_W / 2}px)`;
        n.thr.style.height = `${tm.throttle * 100}%`;
        const cockpit = engine.viewMode === "cockpit";
        n.cockpit.style.display = cockpit ? "block" : "none";
        n.horizon.style.display = cockpit ? "block" : "none";
        if (cockpit) drawHorizon(hz, tm.pitch, tm.roll, hudColor);
        n.vignette.style.opacity = String(0.55 + fx.gTunnel * 0.45);
        n.gtunnel.style.opacity = String(fx.gTunnel);
        n.redout.style.opacity = String(fx.redout * 0.7);
        n.flash.style.opacity = String(s.reducedMotion ? 0 : fx.flash);
        const fl = fx.sunVis;
        n.flare.style.opacity = String(fl * 0.85);
        if (fl > 0.01) {
          const w = el.clientWidth, h = el.clientHeight, cx = w / 2, cy = h / 2;
          flareDots.forEach((d, i) => {
            const f = [0, 0.45, 0.8, 1.25, 1.6][i];
            d.style.transform = `translate3d(${fx.sunX + (cx - fx.sunX) * f * 2 - 0}px, ${fx.sunY + (cy - fx.sunY) * f * 2}px, 0) translate(-50%,-50%)`;
          });
        }
        // place labels nearest-first: keep them on screen and below the top bar, stack overlaps
        {
          const W = el.clientWidth;
          const topMin = el.dataset.touch === "1" ? 112 : 58; // stay below the top bar (and touch quick buttons)
          let n = 0;
          for (let i = 0; i < labels.length; i++) {
            const lab = labels[i];
            if (L[i * 4 + 2] > 0.5) { order[n++] = i; if (lab.style.display === "none") { lab.style.display = "block"; labelSize[i * 2] = 0; } }
            else if (lab.style.display !== "none") lab.style.display = "none";
          }
          const ord = order.subarray(0, n).sort((a, b) => L[a * 4 + 3] - L[b * 4 + 3]);
          for (let k = 0; k < n; k++) {
            const i = ord[k];
            if (labelSize[i * 2] === 0) { labelSize[i * 2] = labels[i].offsetWidth; labelSize[i * 2 + 1] = labels[i].offsetHeight; }
            const lw = labelSize[i * 2], lh = labelSize[i * 2 + 1];
            const x = Math.min(Math.max(L[i * 4], lw / 2 + 6), W - lw / 2 - 6);
            let y = Math.max(L[i * 4 + 1], lh + topMin); // y is the label's bottom edge
            for (let pass = 0; pass < 2; pass++) {
              for (let m = 0; m < k; m++) {
                const bx = placed[m * 4], by = placed[m * 4 + 1], bw = placed[m * 4 + 2], bh = placed[m * 4 + 3];
                if (Math.abs(x - bx) < (lw + bw) / 2 + 4 && y > by - bh - 2 && y - lh < by + 2) {
                  // stack above the nearer label, or below it when above would run into the top bar
                  y = by - bh - 3 - lh >= topMin ? by - bh - 3 : by + lh + 3;
                }
              }
            }
            // step aside from HUD panels: sideways toward the middle if that stays on screen, else below
            let lx = x;
            for (let o = 0; o < obstacleCount; o++) {
              const ox0 = obstacles[o * 4] - 4, oy0 = obstacles[o * 4 + 1] - 4, ox1 = obstacles[o * 4 + 2] + 4, oy1 = obstacles[o * 4 + 3] + 4;
              if (lx + lw / 2 < ox0 || lx - lw / 2 > ox1 || y < oy0 || y - lh > oy1) continue;
              const toLeft = ox0 - lw / 2, toRight = ox1 + lw / 2;
              const leftOk = toLeft - lw / 2 >= 6, rightOk = toRight + lw / 2 <= W - 6;
              if (leftOk && (!rightOk || Math.abs(toLeft - W / 2) <= Math.abs(toRight - W / 2))) lx = toLeft;
              else if (rightOk) lx = toRight;
              else y = oy1 + lh;
            }
            placed[k * 4] = lx; placed[k * 4 + 1] = y; placed[k * 4 + 2] = lw; placed[k * 4 + 3] = lh;
            labels[i].style.transform = `translate3d(${lx | 0}px, ${y | 0}px, 0) translate(-50%, -100%)`;
          }
        }
        if (labelAcc > 0.25) {
          labelAcc = 0;
          measurePanels();
          for (let i = 0; i < labels.length; i++) {
            if (L[i * 4 + 2] < 0.5) continue;
            const p = PLACES[i];
            const d = L[i * 4 + 3];
            const near = d < 12000;
            const name = s.language === "ne" ? p.nameNe : p.name;
            const done = engine.visited[i] ? " ✓" : "";
            const dist = ft ? `${(d / 1609).toFixed(d < 16000 ? 1 : 0)} mi` : `${(d / 1000).toFixed(d < 10000 ? 1 : 0)} km`;
            labelText[i].textContent = near && p.kind === "himal"
              ? `${name}${done} · ${ft ? Math.round(p.height * 3.281).toLocaleString() + " ft" : p.height.toLocaleString() + " m"} · ${dist}`
              : `${name}${done} · ${dist}`;
            labels[i].style.fontSize = `${Math.round((near ? 15 : 12) * s.hudScale)}px`;
            labelSize[i * 2] = 0; // text changed: re-measure on the next frame
            labels[i].style.opacity = engine.visited[i] ? "0.6" : "1";
          }
        }

        // race: gate marker and player tags every frame, panel at text rate
        const race = tm.race;
        {
          const M = engine.gateMarker;
          if (((race && race.phase !== "finished") || (!race && tm.challenge?.marker)) && (M[2] > 0.5 || M[3] > 0.5)) {
            const W = el.clientWidth, H = el.clientHeight;
            let x = M[0], y = M[1];
            const off = M[2] < 0.5;
            if (off) {
              // clamp to an ellipse inside the screen edge, pointing the way to turn
              const cx = W / 2, cy = H / 2, dx = x - cx, dy = y - cy;
              const a = Math.atan2(dy, dx);
              x = cx + Math.cos(a) * (W / 2 - 46);
              y = cy + Math.sin(a) * (H / 2 - 46);
              n.gatearrow.style.transform = `rotate(${a + Math.PI / 2}rad)`;
            }
            n.gatemk.style.display = "block";
            n.gatemk.style.transform = `translate3d(${x | 0}px, ${y | 0}px, 0) translate(-50%, -50%)`;
            n.gatearrow.style.display = off ? "block" : "none";
          } else n.gatemk.style.display = "none";
          const tags = engine.remoteTags;
          for (let i = 0; i < tagEls.length; i++) {
            const tg = tags[i], te = tagEls[i];
            if (!tg || !tg.visible) { if (te.style.display !== "none") te.style.display = "none"; continue; }
            te.style.display = "block";
            te.style.transform = `translate3d(${tg.x | 0}px, ${tg.y | 0}px, 0) translate(-50%, -100%)`;
            te.style.opacity = tg.dist > 15000 ? "0.6" : "1";
          }
          if (labelAcc === 0 || tags.length !== lastCount) {
            lastCount = tags.length;
            for (let i = 0; i < tagEls.length; i++) {
              const tg = tags[i];
              if (!tg) continue;
              const d = ft ? `${(tg.dist / 1609).toFixed(1)} mi` : tg.dist < 1000 ? `${Math.round(tg.dist)} m` : `${(tg.dist / 1000).toFixed(1)} km`;
              const label = tagEls[i].firstElementChild as HTMLElement;
              label.textContent = `${tg.rank ? `P${tg.rank} ` : ""}${tg.name} · ${d}`;
              label.style.borderColor = `#${tg.color.toString(16).padStart(6, "0")}`;
              (tagEls[i].lastElementChild as HTMLElement).style.borderTopColor = `#${tg.color.toString(16).padStart(6, "0")}`;
            }
          }
        }
        if (race && race.phase === "countdown") {
          const c = Math.ceil(race.countdown);
          n.rcount.style.display = "block";
          n.rcount.textContent = c > 3 ? t("getReady", s.language) : String(c);
        } else n.rcount.style.display = "none";

        // ~12 Hz: numbers
        if (textAcc >= 0.08) {
          const special = race || tm.combat || tm.landing || tm.challenge;
          n.scorebox.style.display = special ? "none" : "";
          n.himals.style.display = special ? "none" : "";
          n.race.style.display = race ? "" : "none";
          if (race) {
            n.rpos.textContent = race.phase === "spectating" ? t("spectating", s.language)
              : race.online ? `P${race.position > 0 ? race.position : "–"}/${race.racers}` : t("timeTrial", s.language);
            n.rlap.textContent = race.loop ? `${t("lap", s.language)} ${race.lap}/${race.laps}` : race.courseName;
            n.rgate.textContent = `${t("gate", s.language)} ${Math.min(race.k, race.total)}/${race.total}`;
            n.rtime.textContent = formatRaceTime(race.timeMs);
            n.rtime.style.color = race.phase === "finished" ? "var(--gold)" : "";
            n.gatedist.textContent = race.gateDist > 0
              ? `${ft ? `${(race.gateDist / 1609).toFixed(1)} mi` : race.gateDist < 1000 ? `${Math.round(race.gateDist)} m` : `${(race.gateDist / 1000).toFixed(1)} km`}${race.gateDy > 60 ? " ▲" : race.gateDy < -60 ? " ▼" : ""}`
              : "";
            n.rspawn.style.display = race.respawnIn > 0 ? "block" : "none";
            if (race.respawnIn > 0) n.rspawn.textContent = `${t("respawnIn", s.language)} ${race.respawnIn.toFixed(1)}`;
          } else if (tm.challenge) {
            const c = tm.challenge;
            n.gatedist.textContent = c.markerDist > 0
              ? `${ft ? `${(c.markerDist / 1609).toFixed(1)} mi` : c.markerDist < 1000 ? `${Math.round(c.markerDist)} m` : `${(c.markerDist / 1000).toFixed(1)} km`}${c.markerDy > 80 ? " ▲" : c.markerDy < -80 ? " ▼" : ""}`
              : "";
          }
          textAcc = 0;
          n.score.textContent = Math.floor(tm.score).toLocaleString();
          n.mult.textContent = `×${tm.multiplier.toFixed(1)}`;
          n.mult.style.color = tm.multiplier >= 5 ? "var(--gold)" : "";
          n.combo.textContent = tm.combo > 0 ? `COMBO ${tm.combo}` : "";
          if (tm.timeLeft >= 0) {
            const m = Math.floor(tm.timeLeft / 60), sec = Math.floor(tm.timeLeft % 60);
            n.timer.textContent = `${t("timeLeft", s.language)} ${m}:${sec.toString().padStart(2, "0")}`;
            n.timer.style.color = tm.timeLeft < 30 ? "var(--warn)" : "";
          } else n.timer.textContent = "";
          n.hdg.textContent = `${Math.round(hdg).toString().padStart(3, "0")}°`;
          n.speed.textContent = Math.round(mph ? tm.speed * 0.621371 : tm.speed).toString();
          n.spdUnit.textContent = mph ? "MPH" : "KM/H";
          n.mach.textContent = `M${tm.mach.toFixed(2)}`;
          n.ab.style.opacity = tm.afterburner ? "1" : "0.25";
          const agl = ft ? tm.agl * 3.28084 : tm.agl;
          n.agl.textContent = Math.round(agl).toString();
          n.aglUnit.textContent = ft ? "FT" : "M";
          n.agl.style.color = tm.agl < 30 && !tm.onGround ? "var(--warn)" : tm.agl < 300 ? "var(--good)" : tm.agl > 1000 ? "var(--muted)" : "";
          n.msl.textContent = `${t("msl", s.language)} ${Math.round(ft ? tm.msl * 3.28084 : tm.msl).toLocaleString()}`;
          n.g.textContent = `${tm.gForce.toFixed(1)}G`;
          n.g.style.color = tm.gForce > 7 ? "var(--warn)" : "";
          n.pullup.style.display = tm.pullUp ? "block" : "none";
          n.stall.style.display = tm.stall ? "block" : "none";
          n.bounds.style.display = tm.outOfBounds ? "block" : "none";
          n.gear.textContent = tm.gearDown ? `${t("gear", s.language)} ▼` : `${t("gear", s.language)} ▲`;
          n.gear.style.opacity = tm.gearDown ? "1" : "0.45";
          n.himals.textContent = `${t("himals", s.language)} ${tm.visited}/${HIMALS.length}`;
          if (tm.nearest && !race && !tm.combat && !tm.landing && !tm.challenge) {
            const rel = ((tm.nearest.bearing - hdg + 540) % 360) - 180;
            const arrow = Math.abs(rel) < 15 ? "▲" : rel > 0 ? (rel > 120 ? "▼" : "▶") : (rel < -120 ? "▼" : "◀");
            const d = ft ? `${(tm.nearest.dist / 1609).toFixed(0)} mi` : `${(tm.nearest.dist / 1000).toFixed(0)} km`;
            n.nearest.textContent = `${arrow} ${tm.nearest.name} ${d}`;
          } else if (tm.combat?.active && tm.combat.alive) {
            // the nearest enemy: which way to turn and how far
            let best: { name: string; d: number; brg: number } | null = null;
            for (const c of engine.mapContacts()) {
              if (c.kind !== "enemy" && c.kind !== "leader") continue;
              const d = Math.hypot(c.x - tm.x, c.z - tm.z);
              if (!best || d < best.d) best = { name: c.name, d, brg: (Math.atan2(c.x - tm.x, -(c.z - tm.z)) * 180) / Math.PI };
            }
            if (best) {
              const rel = ((best.brg - hdg + 540) % 360) - 180;
              const arrow = Math.abs(rel) < 15 ? "▲" : rel > 0 ? (rel > 120 ? "▼" : "▶") : (rel < -120 ? "▼" : "◀");
              const d = ft ? `${(best.d / 1609).toFixed(1)} mi` : `${(best.d / 1000).toFixed(1)} km`;
              n.nearest.textContent = `${arrow} ${best.name.toUpperCase()} ${d}`;
            } else n.nearest.textContent = "";
          } else n.nearest.textContent = "";
          n.fps.textContent = s.showFps ? `${tm.fps.toFixed(0)} fps · ${engine.debugInfo()}` : "";
        }
        if (mapAcc >= 0.1 && mapImg) {
          mapAcc = 0;
          // in combat the minimap zooms out so the fight fits; enemies outside stay pinned to the rim
          const range = tm.combat?.active ? 22000 : 14000;
          drawMinimap(mm, mapImg, engine.places, engine.visited, tm.x, tm.z, hdg, range, hudColor, goodColor, engine.mapContacts(), performance.now() % 500 < 300);
        }
      },
    };
    engine.setHud(sink);

    const offPopup = engine.events.on("popup", (p) => {
      const d = document.createElement("div");
      d.className = "popup text-xl sm:text-2xl";
      d.style.top = `${n.popups.childElementCount * 30}px`;
      d.style.color = p.kind === "warn" ? "var(--warn)" : p.kind === "combo" ? "var(--gold)" : "var(--hud)";
      d.textContent = p.points > 0 ? `${p.text}  +${p.points.toLocaleString()}` : p.text;
      d.addEventListener("animationend", () => d.remove());
      if (n.popups.childElementCount > 5) n.popups.firstElementChild?.remove();
      n.popups.appendChild(d);
    });
    return () => {
      engine.setHud(null);
      offPopup();
    };
  }, [engine]);

  const marks: React.ReactNode[] = [];
  for (let d = -180; d <= 540; d += 10) {
    const label = COMPASS_LABEL[d] ?? (d % 30 === 0 ? String(((d % 360) + 360) % 360 / 10) : "");
    marks.push(
      <div key={d} className="absolute top-0 flex flex-col items-center" style={{ left: (d + 180) * TAPE_PX, transform: "translateX(-50%)" }}>
        <div style={{ width: 1.5, height: d % 30 === 0 ? 9 : 5, background: "var(--hud)" }} />
        <div className="text-[10px] font-bold leading-3">{label}</div>
      </div>,
    );
  }
  const lang = settings.language;

  return (
    <div ref={root} data-touch={showButtons ? "0" : "1"} className="hud hud-boot pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-300"
      style={{ opacity: dimmed ? 0.35 : 1, ["--hud-zoom" as string]: settings.hudScale }}>
      <div className="curtain absolute inset-0 z-10 bg-black" />
      {/* screen effects */}
      <div data-k="vignette" className="absolute inset-0" style={{ background: "radial-gradient(ellipse at center, transparent 58%, rgba(0,0,0,0.42) 100%)" }} />
      <div data-k="gtunnel" className="absolute inset-0" style={{ opacity: 0, background: "radial-gradient(ellipse at center, transparent 22%, rgba(0,0,0,0.92) 70%)" }} />
      <div data-k="redout" className="absolute inset-0" style={{ opacity: 0, background: "radial-gradient(ellipse at center, rgba(160,0,0,0.3) 20%, rgba(120,0,0,0.95) 80%)" }} />
      <div data-k="flash" className="absolute inset-0 bg-white" style={{ opacity: 0 }} />
      <div data-k="flare" className="absolute inset-0" style={{ opacity: 0, mixBlendMode: "screen" }}>
        {[180, 40, 70, 26, 110].map((s, i) => (
          <div key={i} className="absolute left-0 top-0 rounded-full" style={{
            width: s, height: s,
            background: i === 0 ? "radial-gradient(circle, rgba(255,250,230,0.75), rgba(255,220,160,0.12) 45%, transparent 70%)"
              : `radial-gradient(circle, rgba(${i % 2 ? "140,200,255" : "255,190,120"},0.28), transparent 70%)`,
          }} />
        ))}
      </div>

      {/* place labels */}
      <div>
        {PLACES.map((p, i) => (
          <div key={p.id} data-label={i} className="absolute left-0 top-0 whitespace-nowrap text-center font-semibold" style={{ display: "none", textShadow: "0 1px 3px #000, 0 0 2px #000" }}>
            <span data-lt className="rounded px-1.5 py-0.5" style={{ background: "rgba(0,0,0,0.35)", color: p.kind === "himal" ? "#ffe08a" : "#cfe6ff" }} />
            <div className="mx-auto mt-0.5" style={{ width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderTop: `7px solid ${p.kind === "himal" ? "#ffd04a" : "#9fd0ff"}` }} />
          </div>
        ))}
      </div>

      {/* cockpit canopy frame and pitch ladder */}
      <svg data-k="cockpit" className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ display: "none" }}>
        <path d="M0 0 L14 0 L4 100 L0 100 Z M100 0 L86 0 L96 100 L100 100 Z" fill="rgba(10,12,16,0.92)" />
        <path d="M0 0 L100 0 L100 5 Q50 11 0 5 Z" fill="rgba(10,12,16,0.92)" />
        <path d="M0 88 Q50 80 100 88 L100 100 L0 100 Z" fill="rgba(18,20,24,0.95)" />
      </svg>
      <canvas data-k="horizon" width={360} height={360} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ display: "none", width: 300, height: 300 }} />

      {/* name tags: up to seven other players, and simulated traffic */}
      <div>
        {Array.from({ length: 11 }, (_, i) => (
          <div key={i} data-tag={i} className="absolute left-0 top-0 whitespace-nowrap text-center text-xs font-bold" style={{ display: "none", textShadow: "0 1px 3px #000" }}>
            <span className="rounded border-b-2 px-1.5 py-0.5 text-white" style={{ background: "rgba(0,0,0,0.45)" }} />
            <div className="mx-auto mt-0.5" style={{ width: 0, height: 0, borderLeft: "5px solid transparent", borderRight: "5px solid transparent", borderTop: "7px solid #fff" }} />
          </div>
        ))}
      </div>

      <CombatOverlay />
      <LandingOverlay />
      <ChallengeOverlay />
      <CrewOverlay />

      {/* next race gate */}
      <div data-k="gatemk" className="absolute left-0 top-0 text-center" style={{ display: "none" }}>
        <div className="mx-auto h-7 w-7 rotate-45 rounded-sm border-[3px]" style={{ borderColor: "#ffcc33", boxShadow: "0 0 10px rgba(255,204,51,0.7)" }} />
        <div data-k="gatearrow" className="absolute left-1/2 top-1/2 -ml-[9px] -mt-[30px] h-0 w-0" style={{ display: "none", borderLeft: "9px solid transparent", borderRight: "9px solid transparent", borderBottom: "14px solid #ffcc33", transformOrigin: "9px 30px" }} />
        <div data-k="gatedist" className="mt-1 whitespace-nowrap text-xs font-black" style={{ color: "#ffcc33", textShadow: "0 1px 3px #000" }} />
      </div>

      {/* race countdown and respawn */}
      <div data-k="rcount" className="race-count absolute left-1/2 top-[30%] -translate-x-1/2 text-7xl font-black sm:text-8xl" style={{ display: "none", color: "var(--gold)", textShadow: "0 4px 18px rgba(0,0,0,0.6)" }} />
      <div data-k="rspawn" className="absolute left-1/2 top-[42%] -translate-x-1/2 text-xl font-black" style={{ display: "none", color: "var(--warn)", textShadow: "0 2px 6px #000" }} />

      {/* top-left: race panel */}
      <div data-k="race" className="hud-compact safe-t safe-l absolute left-0 top-0" style={{ display: "none" }}>
        <div className="hud-box min-w-[160px] px-3 py-1.5">
          <div data-k="rpos" className="text-3xl font-black leading-8" />
          <div data-k="rlap" className="text-sm font-bold" />
          <div data-k="rgate" className="text-sm font-bold opacity-80" />
          <div data-k="rtime" className="font-mono text-xl font-black" />
        </div>
      </div>

      {/* top-left: score */}
      <div data-k="scorebox" className="hud-compact safe-t safe-l absolute left-0 top-0">
        <div className="hud-box min-w-[150px] px-3 py-1.5">
          <div className="hud-label">{t("score", lang).toUpperCase()}</div>
          <div data-k="score" className="text-3xl font-black leading-8">0</div>
          <div className="flex items-baseline gap-2 text-sm font-bold">
            <span data-k="mult">×1.0</span>
            <span data-k="combo" style={{ color: "var(--gold)" }} />
          </div>
          <div data-k="timer" className="text-sm font-bold" />
        </div>
      </div>

      {/* top-centre: heading tape */}
      <div className="hud-compact safe-t absolute left-1/2 top-0 -translate-x-1/2">
        <div className="hud-box relative h-7 overflow-hidden" style={{ width: TAPE_W }}>
          <div data-k="tape" className="absolute left-0 top-0 h-full" style={{ width: 720 * TAPE_PX }}>{marks}</div>
          <div className="absolute left-1/2 top-0 h-full w-[2px] -translate-x-1/2" style={{ background: "var(--hud)", opacity: 0.4 }} />
        </div>
        <div data-k="hdg" className="mt-0.5 text-center text-xs font-bold" />
      </div>

      {/* top-right: buttons + minimap */}
      <div className="hud-compact safe-t safe-r absolute right-0 top-0 flex flex-col items-end gap-2">
        {showButtons && (
          <div className="pointer-events-auto flex gap-1.5">
            {([["pause", "pause", "Pause (P)"], ["view", "eye", "Change view (C)"], ["theme", "sun", "Theme (T)"], ["map", "map", "Map (M)"]] as const).map(([a, icon, label]) => (
              <button key={a} type="button" aria-label={label} title={label} onClick={() => onButton(a)}
                className="hud-box grid h-9 w-9 place-items-center hover:brightness-150" style={{ color: "var(--hud)" }}><Icon name={icon} size={17} /></button>
            ))}
          </div>
        )}
        <canvas data-k="minimap" width={168} height={168} className="pointer-events-auto cursor-pointer rounded-full" style={{ width: 148, height: 148 }} onClick={() => onButton("map")} />
        <div data-k="nearest" className="max-w-[220px] text-right text-xs font-bold" />
      </div>

      {/* left: speed + throttle */}
      {/* on touch layouts the throttle slider owns the lower left, so the speed box moves up */}
      <div className={`hud-compact safe-l absolute left-0 flex -translate-y-1/2 items-end gap-2 ${showButtons ? "top-1/2" : "top-[32%]"}`}>
        <div className="hud-box w-[96px] px-2 py-1">
          <div className="hud-label">{t("speed", lang)} <span data-k="spdunit">KM/H</span></div>
          <div data-k="speed" className="text-2xl font-black leading-7">0</div>
          <div data-k="mach" className="text-xs font-bold opacity-80">M0.00</div>
        </div>
        <div className="flex flex-col items-center">
          <div className="hud-box relative h-[100px] w-[16px] overflow-hidden">
            <div data-k="thr" className="absolute bottom-0 left-0 right-0" style={{ background: "var(--hud)", opacity: 0.75 }} />
          </div>
          <div data-k="ab" className="mt-0.5 text-[10px] font-black" style={{ color: "#ff9a3c", opacity: 0.25 }}>AB</div>
        </div>
      </div>

      {/* right: altitude */}
      {/* on touch layouts it sits higher, clear of the joystick ring */}
      <div className={`hud-compact safe-r absolute right-0 -translate-y-1/2 ${showButtons ? "top-1/2" : "top-[42%]"}`}>
        <div className="hud-box w-[104px] px-2 py-1 text-right">
          <div className="hud-label">{t("agl", lang)} <span data-k="aglunit">M</span></div>
          <div data-k="agl" className="text-2xl font-black leading-7">0</div>
          <div data-k="msl" className="text-xs font-bold opacity-80" />
          <div data-k="g" className="text-xs font-bold" />
        </div>
      </div>

      {/* warnings */}
      <div data-k="pullup" className="blink absolute left-1/2 top-[28%] -translate-x-1/2 rounded-lg border-2 px-4 py-1 text-3xl font-black sm:text-4xl"
        style={{ display: "none", color: "var(--warn)", borderColor: "var(--warn)", background: "rgba(0,0,0,0.35)" }}>{t("pullUp", lang)}</div>
      <div data-k="stall" className="blink absolute left-1/2 top-[40%] -translate-x-1/2 text-2xl font-black" style={{ display: "none", color: "var(--warn)" }}>{t("stall", lang)}</div>
      <div data-k="bounds" className="absolute left-1/2 top-[18%] -translate-x-1/2 text-lg font-black" style={{ display: "none", color: "var(--gold)" }}>{t("leavingNepal", lang)}</div>
      <div data-k="popups" className="absolute left-1/2 top-[20%] h-0 w-0" />

      {/* bottom status */}
      <div className="hud-compact safe-b absolute bottom-0 left-1/2 flex -translate-x-1/2 gap-4 text-xs font-bold">
        <span data-k="gear" />
        <span data-k="himals" />
      </div>
      <div data-k="fps" className="safe-b absolute bottom-0 right-2 text-[10px] font-semibold" />
    </div>
  );
}

function drawHorizon(ctx: CanvasRenderingContext2D, pitch: number, roll: number, color: string): void {
  const w = ctx.canvas.width, h = ctx.canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  // fixed boresight
  ctx.beginPath();
  ctx.moveTo(-26, 0); ctx.lineTo(-10, 0); ctx.lineTo(-5, 6); ctx.moveTo(26, 0); ctx.lineTo(10, 0); ctx.lineTo(5, 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate((-roll * Math.PI) / 180);
  const pxPerDeg = 6;
  ctx.font = "bold 12px system-ui";
  ctx.textBaseline = "middle";
  for (let p = -90; p <= 90; p += 10) {
    const y = (pitch - p) * pxPerDeg;
    if (Math.abs(y) > h / 2 - 10) continue;
    const half = p === 0 ? 150 : 50;
    ctx.globalAlpha = p === 0 ? 0.9 : 0.75;
    ctx.setLineDash(p < 0 ? [6, 5] : []);
    ctx.beginPath();
    ctx.moveTo(-half, y); ctx.lineTo(-18, y);
    ctx.moveTo(18, y); ctx.lineTo(half, y);
    ctx.stroke();
    if (p !== 0) {
      ctx.textAlign = "left";
      ctx.fillText(String(p), half + 5, y);
      ctx.textAlign = "right";
      ctx.fillText(String(p), -half - 5, y);
    }
  }
  ctx.restore();
}

export function formatRaceTime(ms: number): string {
  const m = Math.floor(ms / 60000), sec = Math.floor((ms % 60000) / 1000), cs = Math.floor((ms % 1000) / 10);
  return `${m}:${sec.toString().padStart(2, "0")}.${cs.toString().padStart(2, "0")}`;
}
