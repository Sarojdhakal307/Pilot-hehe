"use client";

import { useEffect, useRef, useState } from "react";
import type { Engine } from "@/game/engine";
import type { Action, Settings, TouchGroup, TouchGroupLayout } from "@/game/types";
import { Icon, type IconName } from "../ui/icons";

interface Props {
  engine: Engine;
  settings: Settings;
  /** Layout editor: groups can be dragged instead of used. */
  editing?: boolean;
  onLayout?: (group: TouchGroup, layout: TouchGroupLayout) => void;
  onAction: (a: Action) => void;
  /** Battle room: weapons cluster. */
  combat?: boolean;
  /** Online room: formation, seat swap and radio buttons. */
  online?: boolean;
  /** Voice chat on: push-to-talk button. */
  voice?: boolean;
}

const buzz = (on: boolean, ms = 12) => { if (on && "vibrate" in navigator) { try { navigator.vibrate(ms); } catch { /* ignore */ } } };

/** Applies dead zone, an expo curve for fine control near centre, and sensitivity. */
function shape(v: number, dead: number, sens: number): number {
  const a = Math.abs(v);
  if (a < dead) return 0;
  const t = (a - dead) / (1 - dead);
  return Math.sign(v) * Math.min(1, Math.pow(t, 1.35) * sens);
}

/** A draggable wrapper so each control group can be repositioned (and hidden) from Settings. */
function Group({ group, layout, editing, onLayout, className, style, children }: {
  group: TouchGroup; layout: TouchGroupLayout; editing: boolean; onLayout?: Props["onLayout"];
  className: string; style: React.CSSProperties; children: React.ReactNode;
}) {
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const start = useRef({ px: 0, py: 0, x: 0, y: 0, id: -1 });
  if (layout.hidden && !editing) return null;
  const pos = drag ?? layout;
  return (
    <div
      data-hud-panel=""
      className={`absolute ${className}`}
      style={{ ...style, transform: `translate(${pos.x}px, ${pos.y}px)`, outline: editing ? "2px dashed rgba(255,255,255,0.7)" : undefined, outlineOffset: 6, opacity: editing && layout.hidden ? 0.3 : undefined, touchAction: "none" }}
      onPointerDown={editing ? (e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { px: e.clientX, py: e.clientY, x: layout.x, y: layout.y, id: e.pointerId };
        setDrag({ x: layout.x, y: layout.y });
      } : undefined}
      onPointerMove={editing ? (e) => {
        if (e.pointerId !== start.current.id) return;
        setDrag({ x: start.current.x + e.clientX - start.current.px, y: start.current.y + e.clientY - start.current.py });
      } : undefined}
      onPointerUp={editing ? (e) => {
        if (e.pointerId !== start.current.id) return;
        start.current.id = -1;
        if (drag) onLayout?.(group, { ...layout, x: Math.round(drag.x), y: Math.round(drag.y) });
        setDrag(null);
      } : undefined}
    >
      {children}
    </div>
  );
}

export function TouchControls({ engine, settings, editing = false, onLayout, onAction, combat = false, online = false, voice = false }: Props) {
  const input = engine.input;
  const ts = settings.touch;
  const scale = ts.size;
  const stickR = 62 * scale;
  const knob = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const thrKnob = useRef<HTMLDivElement>(null);
  const thrTrack = useRef<HTMLDivElement>(null);
  const stickId = useRef(-1);
  const thrId = useRef(-1);
  const origin = useRef({ x: 0, y: 0 });

  // reflect the real throttle (keyboard, afterburner) on the slider when it isn't held
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (thrId.current >= 0 || !thrKnob.current) return;
      thrKnob.current.style.bottom = `${engine.telemetry.throttle * 100}%`;
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      input.resetTouch();
    };
  }, [engine, input]);

  const setStick = (dx: number, dy: number) => {
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    input.setStick(shape(dx, ts.deadZone, ts.sensitivity), shape(dy, ts.deadZone, ts.sensitivity), true); // pull down = nose up
    if (knob.current) knob.current.style.transform = `translate(${dx * stickR}px, ${dy * stickR}px)`;
  };
  const releaseStick = () => {
    stickId.current = -1;
    input.setStick(0, 0, false);
    if (knob.current) knob.current.style.transform = "translate(0,0)";
    if (ghost.current) ghost.current.style.opacity = "0";
  };

  const stickHandlers = editing ? {} : {
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if (stickId.current >= 0) return;
      stickId.current = e.pointerId;
      e.currentTarget.setPointerCapture(e.pointerId);
      if (ts.steer === "drag") {
        origin.current = { x: e.clientX, y: e.clientY };
        if (ghost.current) {
          ghost.current.style.opacity = "1";
          ghost.current.style.transform = `translate(${e.clientX - stickR}px, ${e.clientY - stickR}px)`;
        }
        setStick(0, 0);
      } else {
        const r = e.currentTarget.getBoundingClientRect();
        origin.current = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        setStick((e.clientX - origin.current.x) / stickR, (e.clientY - origin.current.y) / stickR);
      }
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerId !== stickId.current) return;
      setStick((e.clientX - origin.current.x) / stickR, (e.clientY - origin.current.y) / stickR);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => { if (e.pointerId === stickId.current) releaseStick(); },
    onPointerCancel: (e: React.PointerEvent<HTMLDivElement>) => { if (e.pointerId === stickId.current) releaseStick(); },
  };

  const setThrottle = (clientY: number) => {
    const r = thrTrack.current!.getBoundingClientRect();
    const v = Math.min(1, Math.max(0, 1 - (clientY - r.top) / r.height));
    input.setTouchThrottle(v);
    if (thrKnob.current) thrKnob.current.style.bottom = `${v * 100}%`;
  };

  const hold = (on: () => void, off: () => void) => editing ? {} : {
    onPointerDown: (e: React.PointerEvent) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); on(); },
    onPointerUp: off,
    onPointerCancel: off,
    onLostPointerCapture: off,
  };

  const L = ts.layout;
  const btn = "grid place-items-center rounded-full border border-white/30 bg-black/35 font-bold text-white active:bg-white/30";
  const tap = (a: Action) => editing ? {} : { onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); buzz(ts.haptics, 8); onAction(a); } };

  return (
    <div className="pointer-events-none absolute inset-0 select-none" style={{ opacity: ts.opacity }}>
      {/* steering: joystick bottom-right, or the whole right half in drag mode */}
      {ts.steer === "drag" && !editing ? (
        <div className="pointer-events-auto absolute bottom-0 right-0 top-[18%] w-1/2" style={{ touchAction: "none" }} {...stickHandlers}>
          <div ref={ghost} className="fixed left-0 top-0 rounded-full border-2 border-white/40 bg-white/5" style={{ width: stickR * 2, height: stickR * 2, opacity: 0 }}>
            <div ref={knob} className="absolute left-1/2 top-1/2 -ml-6 -mt-6 h-12 w-12 rounded-full bg-white/50" />
          </div>
        </div>
      ) : ts.steer !== "tilt" || editing ? (
        <Group group="stick" layout={L.stick} editing={editing} onLayout={onLayout} className="pointer-events-auto" style={{ right: "max(28px, env(safe-area-inset-right))", bottom: "max(26px, env(safe-area-inset-bottom))" }}>
          <div className="relative rounded-full border-2 border-white/35 bg-black/25" style={{ width: stickR * 2.3, height: stickR * 2.3, touchAction: "none" }} {...stickHandlers}>
            <div className="absolute left-1/2 top-1/2 h-px w-3/4 -translate-x-1/2 bg-white/15" />
            <div className="absolute left-1/2 top-1/2 h-3/4 w-px -translate-y-1/2 bg-white/15" />
            <div ref={knob} className="absolute left-1/2 top-1/2 rounded-full border-2 border-white/70 bg-white/35 shadow-lg"
              style={{ width: stickR * 0.95, height: stickR * 0.95, marginLeft: -stickR * 0.475, marginTop: -stickR * 0.475 }} />
          </div>
        </Group>
      ) : (
        <button type="button" className={`${btn} pointer-events-auto absolute h-12 px-4 text-xs`} style={{ right: "max(28px, env(safe-area-inset-right))", bottom: "max(26px, env(safe-area-inset-bottom))", borderRadius: 999 }}
          onPointerDown={() => engine.input.calibrateTilt()}>Recenter tilt</button>
      )}

      {/* throttle + afterburner bottom-left */}
      <Group group="throttle" layout={L.throttle} editing={editing} onLayout={onLayout} className="pointer-events-auto flex items-end gap-3" style={{ left: "max(22px, env(safe-area-inset-left))", bottom: "max(22px, env(safe-area-inset-bottom))" }}>
        <div className="flex flex-col items-center gap-1">
          <span className="text-[10px] font-bold text-white/80">THR</span>
          <div ref={thrTrack} className="relative rounded-full border-2 border-white/35 bg-black/30" style={{ width: 46 * scale, height: 150 * scale, touchAction: "none" }}
            {...(editing ? {} : {
              onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => { thrId.current = e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); setThrottle(e.clientY); },
              onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => { if (e.pointerId === thrId.current) setThrottle(e.clientY); },
              onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => { if (e.pointerId === thrId.current) { thrId.current = -1; input.setTouchThrottle(null); } },
              onPointerCancel: () => { thrId.current = -1; input.setTouchThrottle(null); },
            })}>
            <div ref={thrKnob} className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 rounded-lg border-2 border-white/80 bg-white/45"
              style={{ width: 54 * scale, height: 26 * scale, bottom: "0%" }} />
          </div>
        </div>
        <button type="button" aria-label="Afterburner" className={`${btn} text-sm`} style={{ width: 70 * scale, height: 70 * scale, background: "rgba(255,120,30,0.35)", borderColor: "rgba(255,170,90,0.7)" }}
          {...hold(() => { input.setTouchAfterburner(true); buzz(ts.haptics, 15); }, () => input.setTouchAfterburner(false))}>AB</button>
      </Group>

      {/* yaw rocker */}
      <Group group="yaw" layout={L.yaw} editing={editing} onLayout={onLayout} className="pointer-events-auto flex gap-2" style={{ left: `calc(max(22px, env(safe-area-inset-left)) + ${150 * scale}px)`, bottom: "max(22px, env(safe-area-inset-bottom))" }}>
        <button type="button" aria-label="Yaw left" className={btn} style={{ width: 52 * scale, height: 52 * scale }} {...hold(() => input.setTouchYaw(-1), () => input.setTouchYaw(0))}>◀</button>
        <button type="button" aria-label="Yaw right" className={btn} style={{ width: 52 * scale, height: 52 * scale }} {...hold(() => input.setTouchYaw(1), () => input.setTouchYaw(0))}>▶</button>
      </Group>

      {/* combat and crew: above the stick, within reach of the right thumb */}
      {!editing && (combat || online) && (
        <div className="pointer-events-auto absolute flex flex-col items-end gap-2" style={{ right: "max(24px, env(safe-area-inset-right))", bottom: `calc(max(26px, env(safe-area-inset-bottom)) + ${stickR * 2.3 + 18}px)` }}>
          {combat && (
            <div className="flex items-end gap-2">
              <div className="grid grid-cols-2 gap-1.5">
                <button type="button" aria-label="Next target" className={`${btn} text-[11px]`} style={{ width: 46 * scale, height: 46 * scale }} onPointerDown={(e) => { e.stopPropagation(); buzz(ts.haptics, 8); input.trigger("target"); }}>TGT</button>
                <button type="button" aria-label="Flares" className={`${btn} text-[11px]`} style={{ width: 46 * scale, height: 46 * scale, borderColor: "rgba(255,200,90,0.7)" }} onPointerDown={(e) => { e.stopPropagation(); buzz(ts.haptics, 8); input.trigger("flares"); }}>FLR</button>
                <button type="button" aria-label="Fire missile" className={`${btn} col-span-2 text-xs`} style={{ height: 46 * scale, borderRadius: 999, background: "rgba(255,90,40,0.3)", borderColor: "rgba(255,120,80,0.8)" }} onPointerDown={(e) => { e.stopPropagation(); buzz(ts.haptics, 25); input.trigger("missile"); }}>MSL</button>
              </div>
              <button type="button" aria-label="Gun" className={`${btn} text-sm`} style={{ width: 84 * scale, height: 84 * scale, background: "rgba(220,40,30,0.35)", borderColor: "rgba(255,110,90,0.85)" }}
                {...hold(() => { input.setTouchFire(true); buzz(ts.haptics, 10); }, () => input.setTouchFire(false))}>GUN</button>
            </div>
          )}
          {online && (
            <div className="flex gap-1.5">
              {voice && (
                <button type="button" aria-label="Radio push to talk" className={`${btn} text-[11px]`} style={{ width: 52 * scale, height: 46 * scale, borderRadius: 14, borderColor: "rgba(255,204,51,0.8)" }}
                  {...hold(() => { input.setTouchRadio(true); buzz(ts.haptics, 10); }, () => input.setTouchRadio(false))}>📻 TX</button>
              )}
              <button type="button" aria-label="Formation" className={`${btn} text-[11px]`} style={{ width: 52 * scale, height: 46 * scale, borderRadius: 14 }} onPointerDown={(e) => { e.stopPropagation(); buzz(ts.haptics, 8); input.trigger("formation"); }}>FORM</button>
              <button type="button" aria-label="Swap seats" className={`${btn} text-[11px]`} style={{ width: 52 * scale, height: 46 * scale, borderRadius: 14 }} onPointerDown={(e) => { e.stopPropagation(); buzz(ts.haptics, 8); input.trigger("controls"); }}>SEAT</button>
            </div>
          )}
        </div>
      )}

      {/* quick buttons */}
      <Group group="buttons" layout={L.buttons} editing={editing} onLayout={onLayout} className="pointer-events-auto flex gap-2" style={{ left: "50%", top: "max(62px, calc(env(safe-area-inset-top) + 52px))", marginLeft: -152 }}>
        {([["pause", "pause", "Pause"], ["view", "eye", "Change view"], ["map", "map", "Map"], ["gear", "gear", "Landing gear"], ["theme", "sun", "Theme"], ["guide", "guide", "Guide"]] as Array<[Action, IconName, string]>).map(([a, icon, label]) => (
          <button key={a} type="button" aria-label={label} className={`${btn} h-11 w-11`} {...tap(a)}><Icon name={icon} size={18} /></button>
        ))}
      </Group>
    </div>
  );
}

