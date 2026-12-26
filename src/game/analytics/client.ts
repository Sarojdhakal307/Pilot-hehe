/**
 * Usage analytics in the browser. Events wait in memory and go to the server in one small batch
 * about once a minute, never while flying, plus a final beacon when the tab closes. Off when the
 * player turns it off, or when the browser sends Do Not Track or Global Privacy Control.
 */
import { LIMITS, type EventName, type EventProps, type WireBatch, type WireEvent } from "./events";

const ENDPOINT = "/api/analytics";
const VISITOR_KEY = "himaljet:vid";
const FLUSH_MS = 60_000;

/** True when the browser asks not to be tracked. */
export function privacySignal(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } | undefined): boolean {
  if (!nav) return false;
  return nav.doNotTrack === "1" || nav.doNotTrack === "yes" || nav.globalPrivacyControl === true;
}

/** Device class from the user agent and touch support. */
export function deviceClass(ua: string, touch: boolean, shortSide: number): "desktop" | "phone" | "tablet" {
  if (/iPad|Tablet/i.test(ua) || (touch && /Macintosh/.test(ua))) return "tablet";
  if (/Mobi|iPhone|Android/i.test(ua)) return shortSide >= 600 && !/Mobi/i.test(ua) ? "tablet" : "phone";
  return "desktop";
}

export function browserName(ua: string): string {
  if (/Edg\//.test(ua)) return "edge";
  if (/OPR\//.test(ua)) return "opera";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/SamsungBrowser\//.test(ua)) return "samsung";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

function randomId(): string {
  const a = new Uint8Array(8);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, "0")).join("");
}

export class Analytics {
  private queue: { name: EventName; at: number; props: EventProps }[] = [];
  private enabled = false;
  private flying = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onceKeys = new Set<string>();
  private visitor = "";
  readonly session = randomId();
  private startedAt = Date.now();
  private firstVisit = false;
  private device: "desktop" | "phone" | "tablet" = "desktop";
  private errors = 0;
  private ended = false;
  /** Seconds in each fps band since the last batch, per tier. */
  private perf = new Map<number, { s60: number; s30: number; s0: number }>();

  /** Called once on page load. `allowed` = the player's setting. */
  start(allowed: boolean, info: { registered: boolean; tier: number }): void {
    if (typeof window === "undefined") return;
    const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
    this.device = deviceClass(nav.userAgent, "ontouchstart" in window, Math.min(screen.width, screen.height));
    try {
      this.visitor = localStorage.getItem(VISITOR_KEY) ?? "";
      if (!/^[a-z0-9]{8,32}$/.test(this.visitor)) {
        this.visitor = randomId();
        this.firstVisit = true;
        localStorage.setItem(VISITOR_KEY, this.visitor);
      }
    } catch {
      this.visitor = randomId(); // storage blocked: a per-load id, counted as a new visitor
      this.firstVisit = true;
    }
    this.setAllowed(allowed && !privacySignal(nav));
    if (!this.enabled) return;
    this.track("session_start", {
      device: this.device, browser: browserName(nav.userAgent), lang: (nav.language || "").slice(0, 8),
      registered: info.registered, first: this.firstVisit, tier: info.tier,
    });
    window.addEventListener("pagehide", this.onHide);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("error", this.onError);
    window.addEventListener("unhandledrejection", this.onRejection);
  }

  /** The player turned analytics on or off. Off drops anything queued and sends nothing more. */
  setAllowed(on: boolean): void {
    const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { globalPrivacyControl?: boolean }) : undefined;
    this.enabled = on && !privacySignal(nav);
    if (!this.enabled) {
      this.queue = [];
      this.perf.clear();
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
      return;
    }
    if (!this.timer && typeof window !== "undefined") this.timer = setInterval(() => this.flush(false), FLUSH_MS);
  }

  get active(): boolean { return this.enabled; }

  /** While flying nothing is sent; the batch waits for the menu, a pause or the next minute on the ground. */
  setFlying(flying: boolean): void { this.flying = flying; }

  track(name: EventName, props: EventProps = {}): void {
    if (!this.enabled) return;
    if (this.queue.length >= LIMITS.maxEvents * 2) this.queue.shift();
    this.queue.push({ name, at: Date.now(), props });
  }

  /** Track an event only the first time `key` is seen this session (funnel steps, features). */
  once(key: string, name: EventName, props: EventProps = {}): void {
    if (!this.enabled || this.onceKeys.has(key)) return;
    this.onceKeys.add(key);
    this.track(name, props);
  }

  funnel(step: string): void { this.once(`funnel:${step}`, "funnel", { step }); }
  feature(f: string): void { this.once(`feature:${f}`, "feature", { f }); }

  /** One second of play at this frame rate and tier. */
  sampleFps(fps: number, tier: number): void {
    if (!this.enabled) return;
    const b = this.perf.get(tier) ?? { s60: 0, s30: 0, s0: 0 };
    if (fps >= 55) b.s60++; else if (fps >= 30) b.s30++; else b.s0++;
    this.perf.set(tier, b);
  }

  error(kind: "js" | "webgl", msg: string): void {
    if (!this.enabled || this.errors >= 10) return;
    this.errors++;
    this.once(`error:${kind}:${msg.slice(0, 80)}`, "error", { kind, msg });
  }

  /** Sends the queue. `final` (tab closing) uses sendBeacon and ignores the flying rule. */
  flush(final: boolean): void {
    if (!this.enabled || (this.flying && !final)) return;
    for (const [tier, b] of this.perf) this.track("perf", { tier, device: this.device, ...b });
    this.perf.clear();
    if (!this.queue.length) return;
    const now = Date.now();
    const batch = this.queue.splice(0, LIMITS.maxEvents);
    const body: WireBatch = {
      v: this.visitor, s: this.session, d: this.device,
      e: batch.map((ev): WireEvent => [ev.name, Math.min(LIMITS.maxAgeMs, now - ev.at), ev.props]),
    };
    let text = JSON.stringify(body);
    while (text.length > LIMITS.maxBodyBytes && body.e.length > 1) {
      body.e.length = Math.floor(body.e.length / 2);
      text = JSON.stringify(body);
    }
    // text/plain keeps it a simple request (no preflight) for both fetch and sendBeacon
    const blob = new Blob([text], { type: "text/plain" });
    if (final && navigator.sendBeacon) navigator.sendBeacon(ENDPOINT, blob);
    else void fetch(ENDPOINT, { method: "POST", body: blob, keepalive: true, credentials: "same-origin" }).catch(() => { /* offline: drop */ });
  }

  private onHide = (): void => {
    if (this.ended) return;
    this.ended = true;
    this.track("session_end", { secs: Math.round((Date.now() - this.startedAt) / 1000) });
    this.flush(true);
  };

  private onVisibility = (): void => {
    // hidden is the last reliable moment on mobile; send what we have without ending the session
    if (document.visibilityState === "hidden") this.flush(true);
  };

  private onError = (e: ErrorEvent): void => { this.error("js", String(e.message || "error")); };
  private onRejection = (e: PromiseRejectionEvent): void => {
    const r = e.reason as { message?: unknown } | undefined;
    this.error("js", String(r?.message ?? r ?? "rejection"));
  };
}

/** One tracker per page. */
export const analytics = new Analytics();
