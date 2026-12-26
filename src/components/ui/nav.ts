"use client";

// Arrow-key and gamepad navigation for the menus. Focus moves to the nearest control in the pressed
// direction, so grids, lists and footers all work without per-screen wiring.

import { useEffect } from "react";

type Dir = "up" | "down" | "left" | "right";

const FOCUSABLE = "button:not([disabled]), a[href], [role=tab], [role=switch], input[type=checkbox], select";

/** The screen on top: the last dialog, else the main menu. */
function activeRoot(): HTMLElement | null {
  const dialogs = document.querySelectorAll<HTMLElement>("[role=alertdialog], [role=dialog], .main-menu");
  return dialogs.length ? dialogs[dialogs.length - 1] : null;
}

function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

export function moveFocus(dir: Dir): boolean {
  const root = activeRoot();
  if (!root) return false;
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
  if (!items.length) return false;
  const cur = document.activeElement as HTMLElement | null;
  if (!cur || !root.contains(cur) || cur === document.body) {
    items[0].focus();
    return true;
  }
  const a = cur.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  let best: HTMLElement | null = null, bestScore = Infinity;
  for (const el of items) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2, by = b.top + b.height / 2;
    const dx = bx - ax, dy = by - ay;
    const along = dir === "up" ? -dy : dir === "down" ? dy : dir === "left" ? -dx : dx;
    if (along <= 4) continue;
    const across = dir === "up" || dir === "down" ? Math.abs(dx) : Math.abs(dy);
    if (across > along * 2 + 24) continue; // stay within a cone, so Right never jumps down a row
    const score = along + across * 2.2;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  if (!best) return false;
  best.focus();
  best.scrollIntoView({ block: "nearest" });
  return true;
}

const KEY_DIR: Record<string, Dir> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };

/** While active: arrow keys move focus between menu controls, and a gamepad drives the menus (A select, B back). */
export function useMenuNav(active: boolean, onBack?: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const dir = KEY_DIR[e.key];
      if (!dir || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      // leave text fields, sliders and dropdowns their own arrow keys
      if (t && (t.tagName === "TEXTAREA" || t.tagName === "SELECT" || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "checkbox"))) return;
      if (moveFocus(dir)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);

    // gamepad: poll ~15 times a second; repeat a held direction after a short delay
    let raf = 0, last = 0, held: string | null = null, heldSince = 0, prevA = false, prevB = false;
    const poll = (now: number) => {
      raf = requestAnimationFrame(poll);
      if (now - last < 66) return;
      last = now;
      const pads = navigator.getGamepads?.() ?? [];
      const gp = [...pads].find((p) => p && p.connected);
      if (!gp) return;
      const b = (i: number) => !!gp.buttons[i]?.pressed;
      const x = gp.axes[0] ?? 0, y = gp.axes[1] ?? 0;
      const dir: Dir | null = b(12) || y < -0.6 ? "up" : b(13) || y > 0.6 ? "down" : b(14) || x < -0.6 ? "left" : b(15) || x > 0.6 ? "right" : null;
      if (dir !== held) { held = dir; heldSince = now; if (dir) moveFocus(dir); }
      else if (dir && now - heldSince > 380) { heldSince = now - 250; moveFocus(dir); }
      const A = b(0), B = b(1);
      if (A && !prevA) {
        const el = document.activeElement as HTMLElement | null;
        if (el && el !== document.body && activeRoot()?.contains(el)) el.click();
        else moveFocus("down");
      }
      if (B && !prevB) {
        const back = activeRoot()?.querySelector<HTMLElement>("[data-back]");
        if (back) back.click();
        else onBack?.();
      }
      prevA = A; prevB = B;
    };
    raf = requestAnimationFrame(poll);
    return () => { window.removeEventListener("keydown", onKey); cancelAnimationFrame(raf); };
  }, [active, onBack]);
}
