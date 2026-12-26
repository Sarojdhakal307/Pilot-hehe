"use client";

import { useEffect, useState } from "react";
import type { Action, AssistLevel, Settings, TouchGroup, ViewMode, WorldThemeId } from "@/game/types";
import { DEFAULT_BINDINGS, defaultSettings, keyName } from "@/game/settings";
import { Input } from "@/game/input/input";
import { t } from "../i18n";
import { ScreenFrame, Tabs, Row, Toggle, Slider, Select, ConfirmDialog } from "./common";

type Tab = "graphics" | "audio" | "controls" | "touch" | "display";

const ACTION_LABELS: Record<Action, string> = {
  pitchUp: "Pitch up (nose up)", pitchDown: "Pitch down (nose down)", rollLeft: "Roll left", rollRight: "Roll right",
  yawLeft: "Yaw left", yawRight: "Yaw right", throttleUp: "Throttle up", throttleDown: "Throttle down", afterburner: "Afterburner",
  view: "Change view", map: "Map", pause: "Pause", guide: "Guide", fullscreen: "Fullscreen", theme: "Change theme", gear: "Landing gear", mute: "Mute",
  fire: "Gun (hold)", missile: "Fire missile", target: "Next target", flares: "Flares", formation: "Formation: join / break",
  controls: "Crew: swap seats / accept", radio: "Radio: push to talk (all jets)", intercom: "Intercom: push to talk (crew)",
};

export { keyName };

export function SettingsScreen({ settings, isTouch, onChange, onBack, onEditLayout, onCapture }: {
  settings: Settings; isTouch: boolean; onChange: (s: Settings) => void; onBack: () => void; onEditLayout: () => void; onCapture: (on: boolean) => void;
}) {
  const L = settings.language;
  const [tab, setTab] = useState<Tab>(isTouch ? "touch" : "graphics");
  const [capture, setCapture] = useState<{ action: Action; slot: number } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });

  // key capture for rebinding (Escape cancels)
  useEffect(() => {
    if (!capture) return;
    onCapture(true);
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code !== "Escape") {
        const bindings = structuredClone(settings.bindings);
        // a key may only do one thing: remove it from every other action first
        for (const a of Object.keys(bindings) as Action[]) bindings[a] = bindings[a].filter((c) => c !== e.code);
        const list = bindings[capture.action];
        list[capture.slot] = e.code;
        bindings[capture.action] = list.filter(Boolean);
        onChange({ ...settings, bindings });
      }
      setCapture(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); onCapture(false); };
  }, [capture, settings, onChange, onCapture]);

  const setTouch = <K extends keyof Settings["touch"]>(k: K, v: Settings["touch"][K]) => onChange({ ...settings, touch: { ...settings.touch, [k]: v } });
  const setGroupHidden = (g: TouchGroup, hidden: boolean) => setTouch("layout", { ...settings.touch.layout, [g]: { ...settings.touch.layout[g], hidden } });

  return (
    <ScreenFrame title={t("settings", L)} icon="settings" onBack={onBack} backLabel={t("back", L)} wide>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[["graphics", t("graphics", L)], ["audio", t("audio", L)], ["controls", t("controls", L)], ["touch", t("touch", L)], ["display", t("display", L)]]} />

      {tab === "graphics" && (
        <div>
          <Row label="Graphics quality" hint="Auto watches the frame rate and adjusts resolution and detail.">
            <Select label="Quality" value={settings.quality} onChange={(v) => set("quality", v)} options={[["auto", "Auto"], ["low", "Low"], ["medium", "Medium"], ["high", "High"], ["ultra", "Ultra"], ["cinematic", "Cinematic (strong GPUs)"]]} />
          </Row>
          <Row label="Bloom & sun glow" hint="Used on High quality and above."><Toggle label="Bloom" checked={settings.bloom} onChange={(v) => set("bloom", v)} /></Row>
          <Row label="Colour grade" hint="The film look on High quality and above.">
            <Select label="Colour grade" value={settings.grade} onChange={(v) => set("grade", v)} options={[["natural", "Photorealistic"], ["military", "Cinematic military"], ["golden", "Golden hour"], ["cold", "Cold high altitude"], ["storm", "Stormy"], ["night", "Night operations"]]} />
          </Row>
          <Row label="Motion blur at speed" hint="Used on High quality and above."><Toggle label="Motion blur" checked={settings.motionBlur} onChange={(v) => set("motionBlur", v)} /></Row>
          <Row label="Show FPS"><Toggle label="Show FPS" checked={settings.showFps} onChange={(v) => set("showFps", v)} /></Row>
        </div>
      )}

      {tab === "audio" && (
        <div>
          <Row label="Mute all"><Toggle label="Mute" checked={settings.muted} onChange={(v) => set("muted", v)} /></Row>
          {(["master", "engine", "effects", "music"] as const).map((k) => (
            <Row key={k} label={k[0].toUpperCase() + k.slice(1)}>
              <Slider label={k} value={settings.volume[k]} onChange={(v) => set("volume", { ...settings.volume, [k]: v })} />
            </Row>
          ))}
          <Row label="Ambient music" hint="A gentle procedural drone in a Himalayan pentatonic scale."><Toggle label="Music" checked={settings.music} onChange={(v) => set("music", v)} /></Row>
          <h3 className="mb-1 mt-5 font-bold">Voice chat (online rooms)</h3>
          <Row label="Voice chat" hint="Talk to other pilots. The browser asks for the microphone the first time."><Toggle label="Voice chat" checked={settings.voice.enabled} onChange={(v) => set("voice", { ...settings.voice, enabled: v })} /></Row>
          <Row label="Crew intercom" hint="Open: your crew hears you all the time. Push to talk: hold the intercom key (B).">
            <Select label="Crew intercom" value={settings.voice.intercom} onChange={(v) => set("voice", { ...settings.voice, intercom: v })} options={[["open", "Open mic"], ["ptt", "Push to talk"]]} />
          </Row>
          <Row label="Open mic in formation" hint="Jets flying in formation hear each other without keying the radio."><Toggle label="Formation open mic" checked={settings.voice.formationOpen} onChange={(v) => set("voice", { ...settings.voice, formationOpen: v })} /></Row>
          <Row label="Radio effect" hint="Other jets sound like a cockpit radio, with static that grows with distance."><Toggle label="Radio effect" checked={settings.voice.radioFx} onChange={(v) => set("voice", { ...settings.voice, radioFx: v })} /></Row>
          <Row label="Voice volume"><Slider label="Voice volume" min={0} max={1.5} value={settings.voice.volume} onChange={(v) => set("voice", { ...settings.voice, volume: v })} /></Row>
        </div>
      )}

      {tab === "controls" && (
        <div>
          <Row label="Control layout" hint="Auto picks touch or keyboard for this device.">
            <Select label="Control layout" value={settings.controlScheme} onChange={(v) => set("controlScheme", v)} options={[["auto", "Auto"], ["keyboard", "Keyboard / mouse"], ["touch", "Touch"]]} />
          </Row>
          <Row label="Flight assist" hint="Arcade levels the wings, holds the nose up in turns and won't stall. Simulation is less filtered with harsher stalls. Every level has the same top speed and turn limits.">
            <Select<AssistLevel> label="Flight assist" value={settings.assist} onChange={(v) => set("assist", v)}
              options={[["arcade", "Arcade (easiest)"], ["assisted", "Assisted"], ["sim", "Simulation"]]} />
          </Row>
          <Row label="Invert Y (pitch)" hint="Off: pull back on the stick raises the nose, like a real jet."><Toggle label="Invert Y" checked={settings.invertY} onChange={(v) => set("invertY", v)} /></Row>
          {(["pitch", "roll", "yaw"] as const).map((k) => (
            <Row key={k} label={`${k[0].toUpperCase() + k.slice(1)} sensitivity`}>
              <Slider label={`${k} sensitivity`} min={0.4} max={1.6} value={settings.sensitivity[k]} onChange={(v) => set("sensitivity", { ...settings.sensitivity, [k]: v })} format={(v) => `${v.toFixed(2)}×`} />
            </Row>
          ))}
          <Row label="Mouse flight" hint="Mouse position steers, wheel = throttle, hold left button = afterburner."><Toggle label="Mouse flight" checked={settings.mouseFlight} onChange={(v) => set("mouseFlight", v)} /></Row>
          <Row label="Gamepad" hint="Left stick fly, right stick yaw, RT/LT throttle, A afterburner, Y view, B gear, Start pause. Combat: RB gun, LB missile, d-pad ↑ target, ↓ flares, ← formation, → radio."><Toggle label="Gamepad" checked={settings.gamepad} onChange={(v) => set("gamepad", v)} /></Row>
          <h3 className="mb-1 mt-5 font-bold">Keyboard bindings</h3>
          <p className="field-label mb-2">Click a key, then press the new key. Esc cancels. Tip: Ctrl+W closes the tab in some browsers, so the − key also lowers throttle.</p>
          <div className="grid gap-1">
            {(Object.keys(ACTION_LABELS) as Action[]).map((a) => (
              <div key={a} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5" style={{ background: "var(--panel-2)" }}>
                <span className="text-sm">{ACTION_LABELS[a]}</span>
                <span className="flex gap-1">
                  {[0, 1].map((slot) => {
                    const code = settings.bindings[a][slot];
                    const active = capture?.action === a && capture.slot === slot;
                    return (
                      <button key={slot} type="button" className="btn min-h-0 min-w-[64px] px-2 py-1 text-xs" onClick={() => setCapture({ action: a, slot })}
                        style={{ borderColor: active ? "var(--accent)" : undefined }}>{active ? "press…" : code ? keyName(code) : "—"}</button>
                    );
                  })}
                </span>
              </div>
            ))}
          </div>
          <button type="button" className="btn mt-3" onClick={() => set("bindings", structuredClone(DEFAULT_BINDINGS))}>Reset keys</button>
        </div>
      )}

      {tab === "touch" && (
        <div>
          <Row label="Steering" hint="Joystick, drag anywhere on the right half, or tilt the device.">
            <Select label="Steering" value={settings.touch.steer} onChange={async (v) => {
              if (v === "tilt" && !(await Input.requestTiltPermission())) return;
              setTouch("steer", v);
            }} options={[["joystick", "Joystick"], ["drag", "Drag pad (right half)"], ["tilt", "Tilt (gyroscope)"]]} />
          </Row>
          <Row label="Control size"><Slider label="Size" min={0.6} max={1.6} value={settings.touch.size} onChange={(v) => setTouch("size", v)} format={(v) => `${v.toFixed(2)}×`} /></Row>
          <Row label="Opacity"><Slider label="Opacity" min={0.2} max={1} value={settings.touch.opacity} onChange={(v) => setTouch("opacity", v)} /></Row>
          <Row label="Sensitivity"><Slider label="Sensitivity" min={0.5} max={2} value={settings.touch.sensitivity} onChange={(v) => setTouch("sensitivity", v)} format={(v) => `${v.toFixed(2)}×`} /></Row>
          <Row label="Dead zone"><Slider label="Dead zone" min={0} max={0.4} step={0.01} value={settings.touch.deadZone} onChange={(v) => setTouch("deadZone", v)} /></Row>
          <Row label="Vibration feedback"><Toggle label="Haptics" checked={settings.touch.haptics} onChange={(v) => setTouch("haptics", v)} /></Row>
          <h3 className="mb-1 mt-5 font-bold">Layout</h3>
          {(["stick", "throttle", "yaw", "buttons"] as TouchGroup[]).map((g) => (
            <Row key={g} label={`Show ${g === "stick" ? "joystick" : g === "throttle" ? "throttle & afterburner" : g === "yaw" ? "yaw buttons" : "quick buttons"}`}>
              <Toggle label={`Show ${g}`} checked={!settings.touch.layout[g].hidden} onChange={(v) => setGroupHidden(g, !v)} />
            </Row>
          ))}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={onEditLayout}>Move controls…</button>
            <button type="button" className="btn" onClick={() => setTouch("layout", defaultSettings(true, false).touch.layout)}>Reset layout</button>
          </div>
        </div>
      )}

      {tab === "display" && (
        <div>
          <Row label="World theme">
            <Select<WorldThemeId> label="World theme" value={settings.worldTheme} onChange={(v) => set("worldTheme", v)}
              options={[["morning", "Morning"], ["noon", "Noon"], ["sunset", "Golden sunset"], ["night", "Night"], ["snowy", "Snowy / cloudy"], ["auto", "Auto time cycle"]]} />
          </Row>
          <Row label="Interface theme">
            <Select label="Interface theme" value={settings.uiTheme} onChange={(v) => set("uiTheme", v)} options={[["nepal", "Nepal (crimson & blue)"], ["dark", "Dark"], ["light", "Light"], ["contrast", "High contrast"]]} />
          </Row>
          <Row label="HUD colour">
            <Select label="HUD colour" value={settings.hudColor} onChange={(v) => set("hudColor", v)} options={[["green", "Green"], ["amber", "Amber"], ["cyan", "Cyan"]]} />
          </Row>
          <Row label="Colour-blind friendly" hint="Blue/orange instead of green/red for good/warning states."><Toggle label="Colour-blind" checked={settings.colorBlind} onChange={(v) => set("colorBlind", v)} /></Row>
          <Row label="Text size" hint="HUD, labels and menus."><Slider label="Text size" min={0.85} max={1.4} step={0.05} value={settings.hudScale} onChange={(v) => set("hudScale", v)} format={(v) => `${Math.round(v * 100)}%`} /></Row>
          <Row label="Reduce motion" hint="Less camera shake, gentler zoom with speed and no screen flashes."><Toggle label="Reduce motion" checked={settings.reducedMotion} onChange={(v) => set("reducedMotion", v)} /></Row>
          <Row label="Share usage statistics" hint="Anonymous counts of which modes and features are used, load times, frame rates and errors. Never your position, chat or IP address. Off automatically if your browser sends Do Not Track. Details on the Privacy page (/privacy).">
            <Toggle label="Share usage statistics" checked={settings.analytics} onChange={(v) => set("analytics", v)} />
          </Row>
          <Row label="Default camera view">
            <Select<ViewMode> label="Camera view" value={settings.view} onChange={(v) => set("view", v)}
              options={[["chase-near", "Chase (near)"], ["chase-far", "Chase (far)"], ["cockpit", "Cockpit"], ["wingtip", "Wingtip"], ["topdown", "Top-down"], ["cinematic", "Cinematic"], ["freelook", "Free-look"]]} />
          </Row>
          <Row label="Speed units"><Select label="Speed units" value={settings.units.speed} onChange={(v) => set("units", { ...settings.units, speed: v })} options={[["kmh", "km/h"], ["mph", "mph"]]} /></Row>
          <Row label="Altitude units"><Select label="Altitude units" value={settings.units.alt} onChange={(v) => set("units", { ...settings.units, alt: v })} options={[["m", "metres"], ["ft", "feet"]]} /></Row>
          <Row label="Language"><Select label="Language" value={settings.language} onChange={(v) => set("language", v)} options={[["en", "English"], ["ne", "नेपाली (Nepali)"]]} /></Row>
          <Row label="Phone orientation" hint="Landscape asks you to rotate; Any lets you play in portrait."><Select label="Orientation" value={settings.orientation} onChange={(v) => set("orientation", v)} options={[["landscape", "Landscape"], ["any", "Any"]]} /></Row>
          <Row label="Race your ghost" hint="Solo races show a see-through jet flying your best run, and gate splits against it. Kept only in this browser."><Toggle label="Race your ghost" checked={settings.raceGhost} onChange={(v) => set("raceGhost", v)} /></Row>
          <Row label="Co-pilot hints"><Toggle label="Hints" checked={settings.hints} onChange={(v) => set("hints", v)} /></Row>
          <Row label="Co-pilot voice" hint="Reads hints aloud with your device's speech voice."><Toggle label="Voice" checked={settings.copilotVoice} onChange={(v) => set("copilotVoice", v)} /></Row>
          <Row label="Replay tutorial"><button type="button" className="btn min-h-0 py-1.5 text-sm" onClick={() => set("tutorialDone", false)}>Reset</button></Row>
          <button type="button" className="btn mt-4" onClick={() => setConfirmReset(true)}>Reset all settings</button>
        </div>
      )}
      {confirmReset && (
        <ConfirmDialog text="Reset every setting to its default? Your flight history is kept." confirmLabel="Reset" cancelLabel={t("cancel", L)}
          onCancel={() => setConfirmReset(false)} onConfirm={() => { setConfirmReset(false); onChange({ ...defaultSettings(isTouch, false), tutorialDone: settings.tutorialDone }); }} />
      )}
    </ScreenFrame>
  );
}
