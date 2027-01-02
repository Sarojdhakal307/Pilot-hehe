"use client";

import { useState } from "react";
import type { Settings, Stats } from "@/game/types";
import { HIMALS, LANDMARKS } from "@/game/himals/himals";
import { t } from "../i18n";
import { ScreenFrame, Tabs } from "./common";
import { keyName } from "./SettingsScreen";

type Tab = "controls" | "scoring" | "himals" | "tips";

export function GuideScreen({ settings, stats, isTouch, onBack }: { settings: Settings; stats: Stats; isTouch: boolean; onBack: () => void }) {
  const L = settings.language;
  const [tab, setTab] = useState<Tab>("controls");
  const [touchView, setTouchView] = useState(isTouch);
  const b = settings.bindings;
  const k = (a: keyof typeof b) => b[a].map(keyName).join(" / ");
  const ft = settings.units.alt === "ft";
  const alt = (m: number) => (ft ? `${Math.round(m * 3.281).toLocaleString()} ft` : `${m.toLocaleString()} m`);

  return (
    <ScreenFrame title={t("guide", L)} icon="guide" onBack={onBack} backLabel={t("back", L)} wide>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[["controls", t("controls", L)], ["scoring", "Scoring"], ["himals", t("himals", L)], ["tips", "Tips"]]} />

      {tab === "controls" && (
        <div>
          <div className="mb-3 flex gap-2">
            <button type="button" className="btn min-h-0 py-1.5 text-sm" aria-pressed={!touchView} style={{ borderColor: !touchView ? "var(--accent)" : undefined }} onClick={() => setTouchView(false)}>⌨ Keyboard</button>
            <button type="button" className="btn min-h-0 py-1.5 text-sm" aria-pressed={touchView} style={{ borderColor: touchView ? "var(--accent)" : undefined }} onClick={() => setTouchView(true)}>📱 Touch</button>
          </div>
          {!touchView ? (
            <table className="w-full text-sm">
              <tbody>
                {([
                  ["Pitch (nose up / down)", `${k("pitchUp")}  ·  ${k("pitchDown")}`],
                  ["Roll left / right", `${k("rollLeft")}  ·  ${k("rollRight")}`],
                  ["Yaw left / right", `${k("yawLeft")}  ·  ${k("yawRight")}`],
                  ["Throttle up / down", `${k("throttleUp")}  ·  ${k("throttleDown")}`],
                  ["Afterburner (hold)", k("afterburner")],
                  ["Change view", k("view")], ["Map", k("map")], ["Pause", k("pause")], ["Guide", k("guide")],
                  ["Fullscreen", k("fullscreen")], ["Change theme", k("theme")], ["Landing gear", k("gear")], ["Mute", k("mute")],
                ] as Array<[string, string]>).map(([a, keys]) => (
                  <tr key={a} className="border-b" style={{ borderColor: "var(--border)" }}>
                    <td className="py-2 pr-3">{a}</td>
                    <td className="py-2 text-right font-mono font-bold">{keys}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <ul className="grid gap-2 text-sm">
              <li><b>Right thumb:</b> joystick steers. Push left/right to roll, pull down to raise the nose, push up to dive. Or drag anywhere on the right half, or tilt the phone (Settings → Touch).</li>
              <li><b>Left thumb:</b> slide the throttle up for power. Hold <b>AB</b> for afterburner.</li>
              <li><b>◀ ▶</b> yaw (rudder) for fine heading corrections.</li>
              <li><b>Top buttons:</b> ❚❚ pause · 👁 view · 🗺 map · ⚙ gear · ☀ theme · ? guide.</li>
              <li>Steer and throttle at the same time with two thumbs. Move or hide any control in Settings → Touch.</li>
            </ul>
          )}
          <p className="field-label mt-3">Mouse flight and gamepads are supported too. Turn them on in Settings → Controls.</p>
        </div>
      )}

      {tab === "scoring" && (
        <div className="grid gap-3 text-sm">
          <p>Points flow every second you fly. The lower you are <b>above the ground</b> (AGL, not sea level), the bigger the multiplier:</p>
          <table className="w-full">
            <tbody>
              {[[`0 – ${alt(300)}`, "×5 (maximum)"], [`${alt(300)} – ${alt(1000)}`, "×5 → ×1"], [`${alt(1000)} – ${alt(3000)}`, "×1 → ×0.2"], [`above ${alt(3000)}`, "almost nothing"]].map(([a, m]) => (
                <tr key={a} className="border-b" style={{ borderColor: "var(--border)" }}><td className="py-1.5">{a}</td><td className="py-1.5 text-right font-bold">{m}</td></tr>
              ))}
            </tbody>
          </table>
          <ul className="grid list-disc gap-1.5 pl-5">
            <li><b>Combo:</b> every 6 s spent below 300 m without a break adds +0.25× (up to 3×). Climb above for more than 1.5 s and it resets.</li>
            <li><b>Valley run:</b> fly low with terrain rising on both sides: +250 every 4 s.</li>
            <li><b>Speed:</b> above 700 km/h while low earns extra points every second.</li>
            <li><b>Himal visit:</b> +5,000 the first time you pass each himal in a run, +2,500 more for a low pass.</li>
            <li><b>Landmarks:</b> +1,500 for Kathmandu, Pokhara, Phewa Lake and Lukla. <b>Safe landing:</b> +1,500.</li>
            <li><b>Mission complete:</b> +20,000 for visiting all ten himals.</li>
          </ul>
          <p className="field-label">Free Flight scores are shown but don&apos;t count toward your best.</p>
        </div>
      )}

      {tab === "himals" && (
        <div className="grid gap-2">
          {[...HIMALS, ...LANDMARKS].map((p) => {
            const found = stats.himalsDiscovered.includes(p.id);
            return (
              <div key={p.id} className="rounded-xl p-3" style={{ background: "var(--panel-2)" }}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-bold">{p.kind === "himal" ? "▲" : "●"} {p.name} <span className="font-normal" style={{ color: "var(--muted)" }}>{p.nameNe}</span></span>
                  <span className="text-sm tabular-nums">{alt(p.height)} {p.kind === "himal" && (found ? <span style={{ color: "var(--good)" }}>✓ discovered</span> : <span style={{ color: "var(--muted)" }}>not yet</span>)}</span>
                </div>
                <p className="field-label mt-1">{L === "ne" ? p.factNe : p.fact}</p>
              </div>
            );
          })}
          <p className="field-label">Map distances are compressed 3× so each mission takes minutes. Heights are real.</p>
        </div>
      )}

      {tab === "tips" && (
        <ul className="grid list-disc gap-2 pl-5 text-sm">
          <li>Take-off: full throttle, wait for ~260 km/h, then pull back gently. The gear retracts by itself once you climb.</li>
          <li>Banking turns the jet. Roll, then pull back to tighten the turn. Watch the G meter: above 9 G you will grey out.</li>
          <li>Too slow and the jet stalls. Lower the nose and add throttle to recover.</li>
          <li>&quot;PULL UP&quot; means you will hit terrain within about 4 seconds on your current path.</li>
          <li>Follow river valleys (Kali Gandaki, Trishuli, Dudh Koshi) to stay low between giants.</li>
          <li>The golden beams in Mission mode mark himals you still need to visit. The arrow under the minimap points to the nearest.</li>
          <li>Press M for the full map. Press C to try the cockpit, wingtip or cinematic views.</li>
          <li>To land: lower the gear (G), slow below 400 km/h, line up with a runway and touch down gently.</li>
          <li className="list-none pt-3 text-xs" style={{ color: "var(--muted)" }}>
            Elevation data: Terrain Tiles on AWS by Mapzen/Tilezen, derived from SRTM and other public sources
            (<a className="underline" href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">attribution</a>).
            Real Nepal preview: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.
            {" "}Land cover © ESA WorldCover project 2021, contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (<a className="underline" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>). Kathmandu Valley ground colour: contains modified Copernicus Sentinel data (2024, 2025, 2026).
            {" "}Rivers, roads and buildings © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> (ODbL).
            {" "}Live aircraft, when switched on: <a className="underline" href="https://www.adsb.lol/" target="_blank" rel="noreferrer">adsb.lol</a> (<a className="underline" href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>). Live weather: Kathmandu airport reports from the US Aviation Weather Center. Aircraft standing at Kathmandu airport are scenery, and are hidden while live aircraft are shown. Nothing here is for real navigation.
            Border outline is approximate and for orientation only.
          </li>
        </ul>
      )}
    </ScreenFrame>
  );
}
