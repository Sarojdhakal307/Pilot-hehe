"use client";

import { useSyncExternalStore } from "react";

export interface DeviceInfo {
  touch: boolean;
  mobile: boolean;
  lowEnd: boolean;
  ios: boolean;
}

export function detectDevice(): DeviceInfo {
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  const noHover = window.matchMedia("(hover: none)").matches;
  const touch = coarse || (navigator.maxTouchPoints > 0 && noHover);
  const ua = navigator.userAgent;
  const ios = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
  const small = Math.min(window.screen.width, window.screen.height) < 820;
  const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency ?? 8;
  return { touch, mobile: touch && (small || ios || /Android/.test(ua)), lowEnd: mem < 4 || cores <= 4, ios };
}

/** Subscribes to a CSS media query without setState-in-effect. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Fullscreen + landscape lock where the platform allows it (Android Chrome); silently ignored elsewhere. */
export async function enterImmersive(lockLandscape: boolean): Promise<void> {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
  try {
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    }
  } catch { /* not allowed (e.g. iPhone Safari) */ }
  if (lockLandscape) {
    try {
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
      await o.lock?.("landscape");
    } catch { /* lock unsupported or not fullscreen */ }
  }
}

export async function toggleFullscreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { /* ignore */ }
}

/** Keeps the screen awake during flights. Re-acquired after the page becomes visible again. */
export class WakeLock {
  private sentinel: { release(): Promise<void> } | null = null;
  private wanted = false;
  async acquire(): Promise<void> {
    this.wanted = true;
    const wl = (navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (!wl || this.sentinel || document.visibilityState !== "visible") return;
    try { this.sentinel = await wl.request("screen"); } catch { this.sentinel = null; }
  }
  async release(): Promise<void> {
    this.wanted = false;
    const s = this.sentinel;
    this.sentinel = null;
    try { await s?.release(); } catch { /* ignore */ }
  }
  /** Call on visibilitychange: the browser drops the lock when hidden. */
  async refresh(): Promise<void> {
    this.sentinel = null;
    if (this.wanted) await this.acquire();
  }
}

export function speak(text: string, lang: string): void {
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "ne" ? "ne-NP" : "en-GB";
    u.rate = 1.05;
    u.pitch = 0.95;
    window.speechSynthesis.speak(u);
  } catch { /* ignore */ }
}

export function formatDuration(s: number): string {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h > 0 ? `${h}h ${m}m` : `${m}:${sec.toString().padStart(2, "0")}`;
}
