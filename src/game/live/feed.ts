// Asks our own server (never the public feeds) for live aircraft and weather while they are wanted.
import type { LiveData, LiveWeather } from "./data";

export type LiveState = "off" | "waiting" | "live" | "unavailable";
/** Seconds between questions: for aircraft, and when only the weather is wanted. */
const PLANES_EVERY = 15, WEATHER_EVERY = 300;
/** Without a good answer for this long (s), live aircraft give way to simulated ones. */
const GIVE_UP = 60;

async function ask(): Promise<LiveData | "off"> {
  const r = await fetch("/live.json", { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (r.status === 404) return "off";
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json() as Promise<LiveData>;
}

/** Does this server offer live data? */
export const liveOffered = (): Promise<boolean> => fetch("/live.json", { method: "HEAD", cache: "no-store" }).then((r) => r.ok, () => false);

export class LiveFeed {
  planes: LiveState = "off";
  weather: LiveWeather | null = null;
  private offset = 0;
  private next = 0;
  private good = -Infinity;
  private busy = false;
  private offered = true;

  constructor(private onPlanes: (d: LiveData) => void, private get: () => Promise<LiveData | "off"> = ask, private clock: () => number = Date.now) {}

  /** The server's clock (ms). */
  now(): number {
    return this.clock() + this.offset;
  }

  /** Call every frame with what is wanted. hidden: the page is in the background. */
  update(planes: boolean, weather: boolean, hidden: boolean): void {
    const t = this.clock();
    if (!planes) this.planes = "off";
    else if (this.planes === "off") { this.planes = this.offered ? "waiting" : "unavailable"; this.good = t; this.next = Math.min(this.next, t); }
    if (planes && this.planes !== "unavailable" && t - this.good > GIVE_UP * 1000) this.planes = "unavailable";
    if (!this.offered || this.busy || hidden || !(planes || weather) || t < this.next) return;
    this.next = t + (planes ? PLANES_EVERY : WEATHER_EVERY) * 1000;
    this.busy = true;
    this.get().then((d) => {
      if (d === "off") { this.offered = false; this.weather = null; if (this.planes !== "off") this.planes = "unavailable"; return; }
      this.offset = d.now - this.clock();
      this.weather = d.weather;
      if (!d.planes || this.planes === "off") return;
      this.good = this.clock();
      this.planes = "live";
      this.onPlanes(d);
    }).catch(() => { /* asked again at the next turn */ }).finally(() => { this.busy = false; });
  }
}
