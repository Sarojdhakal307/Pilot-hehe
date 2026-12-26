"use client";

import type { Settings, Telemetry } from "@/game/types";

const TONE: Record<string, string> = { info: "#7fd3ff", good: "var(--good)", warn: "var(--gold)" };

/**
 * Challenge layer of the HUD (airshow and the other Phase 10 challenges): a panel with what to do
 * now, a centre cue for judging calls and warnings, and a status row. Static DOM; the writer
 * runs about 12 times a second (no React state per frame).
 */
export function ChallengeOverlay() {
  return (
    <div data-ch="root" style={{ display: "none" }}>
      <div className="hud-compact safe-t safe-l absolute left-0 top-0">
        <div className="hud-box grid min-w-[180px] max-w-[300px] gap-0.5 px-3 py-1.5 text-sm font-bold">
          <div data-ch="title" className="hud-label truncate" />
          <div data-ch="big" className="text-xl font-black leading-6" />
          <div data-ch="line" className="text-xs opacity-80" />
          <div className="flex justify-between gap-3 text-xs tabular-nums">
            <span data-ch="time" />
            <span data-ch="progress" />
          </div>
        </div>
      </div>
      <div data-ch="cue" className="absolute left-1/2 top-[62px] -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-black tracking-wider"
        style={{ display: "none", background: "rgba(0,0,0,0.4)", textShadow: "0 1px 2px #000" }} />
      <div className="hud-compact safe-b absolute bottom-[26px] left-1/2 -translate-x-1/2">
        <div data-ch="status" className="whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-black tabular-nums" style={{ background: "rgba(0,0,0,0.4)", textShadow: "0 1px 2px #000" }} />
      </div>
    </div>
  );
}

export function bindChallengeHud(el: HTMLElement): (tm: Telemetry, dt: number, s: Settings) => void {
  const q = (k: string) => el.querySelector<HTMLElement>(`[data-ch="${k}"]`)!;
  const n = { root: q("root"), title: q("title"), big: q("big"), line: q("line"), time: q("time"), progress: q("progress"), cue: q("cue"), status: q("status") };
  let shown = false;
  let acc = 1;
  return (tm, dt) => {
    const c = tm.challenge;
    const on = !!c;
    if (on !== shown) { n.root.style.display = on ? "" : "none"; shown = on; }
    if (!c) return;
    acc += dt;
    if (acc < 0.08) return;
    acc = 0;
    // touch layouts keep a row of quick buttons under the heading tape
    if (n.cue.dataset.top !== el.dataset.touch) { n.cue.dataset.top = el.dataset.touch; n.cue.style.top = el.dataset.touch === "1" ? "118px" : ""; }
    n.title.textContent = `${c.title} · ${c.sub}`;
    n.big.textContent = c.big;
    n.line.textContent = c.line;
    n.line.style.display = c.line ? "" : "none";
    if (c.timeLeft >= 0) {
      const m = Math.floor(c.timeLeft / 60), sec = Math.floor(c.timeLeft % 60);
      n.time.textContent = `${m}:${sec.toString().padStart(2, "0")}`;
      n.time.style.color = c.timeLeft < 30 ? "var(--warn)" : "";
    } else n.time.textContent = "";
    n.progress.textContent = c.progress;
    if (c.cue) {
      n.cue.style.display = "";
      n.cue.textContent = c.cue;
      n.cue.style.color = TONE[c.cueTone];
    } else n.cue.style.display = "none";
    n.status.textContent = c.status;
    n.status.style.color = TONE[c.statusTone];
  };
}
