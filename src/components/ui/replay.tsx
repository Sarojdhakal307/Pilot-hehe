"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, PhotoSettings } from "@/game/engine";
import type { GradeId } from "@/game/types";
import { REPLAY_CAMS, type ReplayCam } from "@/game/camera/cameraRig";
import type { TapeEvent } from "@/game/replay/tape";
import { Icon } from "./icons";

const CAM_LABEL: Record<ReplayCam, string> = {
  auto: "Auto", chase: "Chase", cockpit: "Cockpit", formation: "Formation", flyby: "Flyby", tracking: "Tracking", free: "Free",
};
const SPEEDS = [0.25, 0.5, 1, 2] as const;
const EVENT_LABEL: Record<TapeEvent["k"], string> = {
  crash: "Crash", respawn: "Respawn", gate: "Gate", finish: "Finish", land: "Touchdown", boom: "Sonic boom", place: "New place",
};
const GRADES: Array<[GradeId, string]> = [
  ["natural", "Natural"], ["golden", "Golden"], ["cold", "Cold"], ["military", "Military"], ["storm", "Storm"], ["night", "Night"],
];

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Saves a photo in the browser: the share sheet where the device has one for files, otherwise a download. */
async function deliverPhoto(blob: Blob): Promise<"shared" | "saved"> {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  const name = `himaljet-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.png`;
  const file = new File([blob], name, { type: "image/png" });
  const touch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: "Himal Jet" });
      return "shared";
    } catch { /* cancelled: fall back to a download */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "saved";
}

/**
 * Replay player: timeline with the flight's moments, play/pause, speed and slow motion, cameras,
 * the flight HUD on or off, a clean view, photo mode, and saving the replay in this browser.
 */
export function ReplayControls({ engine, hud, onHud, onClose, onSave, saved, title, onToast }: {
  engine: Engine;
  hud: boolean;
  onHud: (on: boolean) => void;
  onClose: () => void;
  /** Absent for a replay that is already saved. */
  onSave?: () => void;
  saved: boolean;
  title: string;
  onToast: (text: string) => void;
}) {
  const [info, setInfo] = useState(() => engine.replayInfo);
  const [clean, setClean] = useState(false);
  const [photo, setPhoto] = useState(false);
  const rangeRef = useRef<HTMLInputElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const scrubbing = useRef(false);

  // the timeline follows playback without re-rendering React every frame
  useEffect(() => {
    let raf = 0, last = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const i = engine.replayInfo;
      if (!i) return;
      if (rangeRef.current && !scrubbing.current) rangeRef.current.value = String(i.t);
      if (timeRef.current) timeRef.current.textContent = `${mmss(Math.min(i.t, i.duration))} / ${mmss(i.duration)}`;
      const key = `${i.paused}|${i.speed}|${i.cam}|${i.duration}`;
      if (key !== last) { last = key; setInfo({ ...i }); }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  const togglePause = useCallback(() => {
    const i = engine.replayInfo;
    if (i) engine.setReplayPaused(!i.paused);
  }, [engine]);
  const skip = useCallback((ds: number) => {
    const i = engine.replayInfo;
    if (i) engine.seekReplay(i.t + ds);
  }, [engine]);
  const cycleCam = useCallback((d: number) => {
    const i = engine.replayInfo;
    if (!i) return;
    const k = REPLAY_CAMS.indexOf(i.cam);
    engine.setReplayCam(REPLAY_CAMS[(k + d + REPLAY_CAMS.length) % REPLAY_CAMS.length]);
  }, [engine]);
  const stepSpeed = useCallback((d: number) => {
    const cur = engine.replayInfo?.speed ?? 1;
    const k = Math.max(0, SPEEDS.findIndex((s) => s >= cur));
    engine.setReplaySpeed(SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, k + d))]);
  }, [engine]);
  const openPhoto = useCallback(() => {
    if (engine.setPhoto(true)) { setPhoto(true); setClean(false); }
  }, [engine]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type !== "range") return;
      if (e.target instanceof HTMLSelectElement) return;
      if (clean) { e.preventDefault(); setClean(false); return; }
      if (photo) return; // the photo panel has its own keys
      const k = e.key.toLowerCase();
      if (k === " " || k === "k") { e.preventDefault(); togglePause(); }
      else if (k === "arrowleft" || k === "j") { e.preventDefault(); skip(-5); }
      else if (k === "arrowright" || k === "l") { e.preventDefault(); skip(5); }
      else if (k === "c") cycleCam(1);
      else if (k === "h") onHud(!hud);
      else if (k === "u") setClean(true);
      else if (k === "p") openPhoto();
      else if (k === "escape") onClose();
      else if (k === "," || k === "<") stepSpeed(-1);
      else if (k === "." || k === ">") stepSpeed(1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [engine, clean, photo, hud, onHud, onClose, togglePause, skip, cycleCam, openPhoto, stepSpeed]);

  if (!info) return null;

  if (photo) {
    return <PhotoPanel engine={engine} onClose={() => { engine.setPhoto(false); setPhoto(false); }} onToast={onToast} />;
  }

  if (clean) {
    // nothing on screen: a tap or any key brings the controls back
    return (
      <button type="button" className="absolute inset-0 z-30 cursor-default" aria-label="Show replay controls" onClick={() => setClean(false)}
        onPointerDown={(e) => e.stopPropagation()} style={{ background: "transparent" }} />
    );
  }

  return (
    <div className="rp-bar safe-b" role="region" aria-label="Replay controls">
      <div className="rp-head">
        <span className="rp-tag"><Icon name="film" size={15} /> Replay</span>
        <span className="rp-title">{title}</span>
        <span ref={timeRef} className="rp-time tabular-nums" aria-live="off">0:00 / {mmss(info.duration)}</span>
      </div>
      <div className="rp-track">
        <input ref={rangeRef} type="range" className="rp-range" aria-label="Replay position" min={0} max={info.duration} step={0.05} defaultValue={0}
          onPointerDown={() => { scrubbing.current = true; }}
          onPointerUp={() => { scrubbing.current = false; }}
          onBlur={() => { scrubbing.current = false; }}
          onChange={(e) => engine.seekReplay(Number(e.target.value))} />
        <div className="rp-marks" aria-hidden>
          {info.events.filter((e) => e.k !== "respawn").map((e, i) => (
            <span key={i} className={`rp-mark rp-${e.k}`} style={{ left: `${(e.t / Math.max(info.duration, 0.1)) * 100}%` }} title={`${EVENT_LABEL[e.k]} ${mmss(e.t)}`} />
          ))}
        </div>
      </div>
      <div className="rp-row">
        <div className="rp-group">
          <button type="button" className="rp-btn rp-skip" aria-label="Back 5 seconds" title="Back 5 s (←)" onClick={() => skip(-5)}><Icon name="back" size={18} /></button>
          <button type="button" className="rp-btn rp-play" aria-label={info.paused ? "Play" : "Pause"} title="Play / pause (Space)" onClick={togglePause}>
            <Icon name={info.paused ? "play" : "pause"} size={18} />
          </button>
          <button type="button" className="rp-btn rp-skip" aria-label="Forward 5 seconds" title="Forward 5 s (→)" onClick={() => skip(5)}><Icon name="chevron" size={18} /></button>
        </div>
        <div className="rp-group" role="radiogroup" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={info.speed === s} className="rp-chip" onClick={() => engine.setReplaySpeed(s)}>
              {s === 0.25 ? "¼×" : s === 0.5 ? "½×" : `${s}×`}
            </button>
          ))}
        </div>
        <label className="rp-group rp-cam">
          <Icon name="camera" size={17} />
          <span className="sr-only">Camera</span>
          <select aria-label="Camera" value={info.cam} onChange={(e) => engine.setReplayCam(e.target.value as ReplayCam)}>
            {REPLAY_CAMS.map((c) => <option key={c} value={c}>{CAM_LABEL[c]}</option>)}
          </select>
        </label>
        <div className="rp-group rp-end">
          <button type="button" className="rp-btn" role="switch" aria-checked={hud} aria-label="Flight HUD" title="Flight HUD (H)" onClick={() => onHud(!hud)}>
            <Icon name="gauge" size={18} /><span className="rp-lbl">HUD</span>
          </button>
          <button type="button" className="rp-btn" aria-label="Clean view" title="Clean view (U): tap to bring the controls back" onClick={() => setClean(true)}>
            <Icon name="eye" size={18} /><span className="rp-lbl">Clean</span>
          </button>
          <button type="button" className="rp-btn" aria-label="Photo mode" title="Photo mode (P)" onClick={openPhoto}>
            <Icon name="camera" size={18} /><span className="rp-lbl">Photo</span>
          </button>
          {onSave && (
            <button type="button" className="rp-btn" aria-label={saved ? "Replay saved" : "Save replay"} disabled={saved} onClick={onSave} title="Keep this replay in this browser">
              <Icon name={saved ? "check" : "download"} size={18} /><span className="rp-lbl">{saved ? "Saved" : "Save"}</span>
            </button>
          )}
          <button type="button" className="rp-btn rp-close" aria-label="Close replay" title="Close (Esc)" onClick={onClose}><Icon name="close" size={18} /></button>
        </div>
      </div>
      {info.cam === "free" && <p className="rp-hint">Drag to move the camera · scroll or pinch to zoom</p>}
    </div>
  );
}

/** Photo mode: the moment is frozen; a free camera, depth of field, motion blur and grading; take a PNG. */
export function PhotoPanel({ engine, onClose, onToast }: { engine: Engine; onClose: () => void; onToast: (text: string) => void }) {
  const [ps, setPs] = useState<PhotoSettings | null>(() => engine.photoSettings);
  const [ready, setReady] = useState(engine.photoEffects);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [jetDist, setJetDist] = useState(() => Math.round(engine.cameraDistance));

  useEffect(() => {
    // effects may need a moment on Low quality (the post chain compiles in the background)
    const id = setInterval(() => {
      setReady(engine.photoEffects);
      setJetDist(Math.round(engine.cameraDistance));
    }, 250);
    return () => clearInterval(id);
  }, [engine]);

  const set = useCallback((patch: Partial<PhotoSettings>) => {
    engine.setPhotoSettings(patch);
    setPs(engine.photoSettings);
  }, [engine]);

  const take = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const blob = await engine.capturePhoto();
      if (!blob) { onToast("Couldn't take the photo"); return; }
      const how = await deliverPhoto(blob);
      onToast(how === "shared" ? "Photo shared" : "Photo saved to your downloads");
    } finally {
      setBusy(false);
    }
  }, [engine, busy, onToast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLSelectElement) return;
      const k = e.key.toLowerCase();
      if (k === "escape") { e.preventDefault(); onClose(); }
      else if (k === "enter" && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); void take(); }
      else if (k === "u") setHidden((h) => !h);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, take]);

  if (!ps) return null;

  if (hidden) {
    return (
      <div className="ph-mini safe-b">
        <button type="button" className="btn btn-primary" onClick={() => void take()} disabled={busy}><Icon name="camera" size={18} /> Take photo</button>
        <button type="button" className="btn" onClick={() => setHidden(false)}><Icon name="settings" size={18} /> Settings</button>
      </div>
    );
  }

  const focusAuto = ps.focus === 0;
  return (
    <aside className="ph-panel" role="dialog" aria-label="Photo mode">
      <header className="ph-head">
        <h2><Icon name="camera" size={18} /> Photo mode</h2>
        <button type="button" className="rp-btn" aria-label="Close photo mode" title="Close (Esc)" onClick={onClose}><Icon name="close" size={18} /></button>
      </header>
      <p className="ph-hint">Drag to move the camera · scroll or pinch to zoom.</p>
      {!ready && <p className="ph-note" role="status">Preparing effects…</p>}
      <div className="ph-body">
        <PhSlider label="Depth of field" value={ps.aperture} onChange={(v) => set({ aperture: v })} fmt={(v) => (v === 0 ? "Off" : `${Math.round(v * 100)}%`)} />
        <div className="ph-field">
          <div className="ph-lbl">
            <span>Focus</span>
            <button type="button" className="rp-chip" role="switch" aria-checked={focusAuto} onClick={() => set({ focus: focusAuto ? Math.max(10, jetDist) : 0 })}>On the jet</button>
          </div>
          {!focusAuto && (
            <input type="range" aria-label="Focus distance" min={0} max={1} step={0.005} value={Math.log(ps.focus / 5) / Math.log(4000)}
              onChange={(e) => set({ focus: Math.round(5 * Math.pow(4000, Number(e.target.value))) })} />
          )}
          <span className="ph-val tabular-nums">{focusAuto ? `${jetDist} m` : ps.focus >= 1000 ? `${(ps.focus / 1000).toFixed(1)} km` : `${ps.focus} m`}</span>
        </div>
        <PhSlider label="Motion blur" value={ps.shutter} onChange={(v) => set({ shutter: v })}
          fmt={(v) => (v === 0 ? "Off" : `1/${Math.round(15 / v)} s`)} />
        <div className="ph-field">
          <div className="ph-lbl"><span>Colour grade</span></div>
          <div className="ph-grades" role="radiogroup" aria-label="Colour grade">
            {GRADES.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={ps.grade === id} className="rp-chip" onClick={() => set({ grade: id })}>{label}</button>
            ))}
          </div>
        </div>
        <PhSlider label="Exposure" value={ps.exposure} min={-2} max={2} step={0.1} onChange={(v) => set({ exposure: v })}
          fmt={(v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} EV`} />
        <PhSlider label="Vignette" value={ps.vignette} onChange={(v) => set({ vignette: v })} />
      </div>
      <footer className="ph-foot">
        <button type="button" className="btn" onClick={() => setHidden(true)} title="Hide the panel (U)"><Icon name="eye" size={18} /> Hide</button>
        <button type="button" className="btn btn-primary" onClick={() => void take()} disabled={busy} title="Take photo (Enter)">
          <Icon name="camera" size={18} /> {busy ? "Saving…" : "Take photo"}
        </button>
      </footer>
    </aside>
  );
}

function PhSlider({ label, value, onChange, min = 0, max = 1, step = 0.05, fmt }: {
  label: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; fmt?: (v: number) => string;
}) {
  return (
    <label className="ph-field">
      <div className="ph-lbl"><span>{label}</span></div>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="ph-val tabular-nums">{fmt ? fmt(value) : `${Math.round(value * 100)}%`}</span>
    </label>
  );
}
