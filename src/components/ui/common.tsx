"use client";

import { useEffect, useRef } from "react";
import { Icon, type IconName } from "./icons";

/** A centred, scrollable panel with a title bar; used by every menu screen. */
export function ScreenFrame({ title, onBack, backLabel, children, wide = false, footer, icon, accent, kicker }: {
  title: string; onBack?: () => void; backLabel?: string; children: React.ReactNode; wide?: boolean; footer?: React.ReactNode;
  /** Optional title icon, tinted with accent. */
  icon?: IconName; accent?: string;
  /** Small caption above the title. */
  kicker?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // move focus into the screen for keyboard and screen-reader users
    ref.current?.querySelector<HTMLElement>("button, [tabindex]")?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center p-3 sm:p-6 safe-t safe-b safe-l safe-r" style={{ background: "radial-gradient(ellipse at center, rgba(4,8,20,0.35), rgba(4,8,20,0.62))" }} role="dialog" aria-label={title}>
      <div ref={ref} className={`panel screen-enter flex max-h-full w-full flex-col ${wide ? "max-w-4xl" : "max-w-xl"}`}>
        <div className="flex items-center gap-3 border-b px-3 py-2.5 sm:px-4" style={{ borderColor: "var(--border)" }}>
          {onBack && (
            <button type="button" data-back className="btn btn-ghost h-11 w-11 min-h-0 shrink-0 px-0" onClick={onBack} aria-label={backLabel ?? "Back"}>
              <Icon name="back" size={20} />
            </button>
          )}
          {icon && (
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ color: accent ?? "var(--text)", background: `color-mix(in srgb, ${accent ?? "var(--text)"} 15%, transparent)` }}>
              <Icon name={icon} size={19} />
            </span>
          )}
          <div className="min-w-0">
            {kicker && <div className="ui-cap leading-tight">{kicker}</div>}
            <h2 className="truncate text-lg font-extrabold leading-tight tracking-tight">{title}</h2>
          </div>
        </div>
        <div className="scroll-y flex-1 px-4 py-4">{children}</div>
        {footer && <div className="border-t px-4 py-3" style={{ borderColor: "var(--border)" }}>{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<[T, string]>; value: T; onChange: (t: T) => void }) {
  return (
    <div role="tablist" className="scroll-x mb-4 flex gap-1 overflow-x-auto pb-1" style={{ touchAction: "pan-x" }}>
      {tabs.map(([k, label]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className="tab" onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  );
}

export function Row({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b py-2.5" style={{ borderColor: "var(--border)" }}>
      <span className="min-w-[40%]">
        <span className="block font-semibold">{label}</span>
        {hint && <span className="field-label">{hint}</span>}
      </span>
      <span className="flex min-w-[45%] flex-1 justify-end">{children}</span>
    </label>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    // the button is a full 44 px touch target; the visible track sits inside it
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="toggle -my-2 grid h-11 w-14 place-items-center">
      <span className="relative h-7 w-12 rounded-full transition-colors" style={{ background: checked ? "var(--accent)" : "var(--panel-2)", border: "1px solid var(--border)" }}>
        <span className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left]" style={{ left: checked ? 24 : 3 }} />
      </span>
    </button>
  );
}

export function Slider({ value, onChange, min = 0, max = 1, step = 0.05, label, format }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; label: string; format?: (v: number) => string;
}) {
  return (
    <span className="flex w-full max-w-[260px] items-center gap-3">
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="w-12 text-right text-sm tabular-nums" style={{ color: "var(--muted)" }}>{format ? format(value) : `${Math.round(value * 100)}%`}</span>
    </span>
  );
}

export function Select<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: Array<[T, string]>; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
    </select>
  );
}

export function ConfirmDialog({ text, confirmLabel, cancelLabel, onConfirm, onCancel }: {
  text: string; confirmLabel: string; cancelLabel: string; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/60 p-4" role="alertdialog" aria-modal>
      <div className="panel screen-enter max-w-sm p-5">
        <p className="mb-5">{text}</p>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className="btn btn-primary" style={{ background: "var(--warn)" }} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}
