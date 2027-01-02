// Live aircraft and weather for the Real Nepal world (/live.json). Off unless LIVE_DATA=1. The server
// asks the two public feeds itself and everyone shares the answer, so however many people play, a
// feed gets one request per interval, and none while nobody is looking. Nothing about players is sent.
import type { IncomingMessage, ServerResponse } from "node:http";
import { readAircraft, readWeather, type LiveData, type LivePlane, type LiveWeather } from "../game/live/data";

/** Aircraft: adsb.lol (Open Database License). A circle of 250 nautical miles around mid-Nepal. */
const AIRCRAFT_URL = "https://api.adsb.lol/v2/point/28.2/84.2/250";
/** Weather: Kathmandu airport's own report, from the US Aviation Weather Center. */
const WEATHER_URL = "https://aviationweather.gov/api/data/metar?ids=VNKT&format=json";
const MAX_BYTES = 2_000_000;

type Get = (url: string) => Promise<unknown>;

export async function getJson(url: string): Promise<unknown> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.text();
  if (body.length > MAX_BYTES) throw new Error("answer too large");
  return JSON.parse(body);
}

/** One feed: asked at most once per interval, more rarely while it fails. */
class Feed<T> {
  private value: T | null = null;
  private good = -Infinity;
  private next = -Infinity;
  private fails = 0;
  private busy: Promise<void> | null = null;
  constructor(private url: string, private every: number, private keep: number, private read: (raw: unknown, now: number) => T, private get: Get, private clock: () => number) {}

  async latest(): Promise<T | null> {
    if (!this.busy && this.clock() >= this.next) {
      this.next = this.clock() + this.every;
      this.busy = this.get(this.url).then((raw) => {
        this.value = this.read(raw, this.clock());
        this.good = this.clock();
        this.fails = 0;
      }).catch(() => {
        this.fails++;
        this.next = this.clock() + Math.min(600_000, this.every * 2 ** this.fails);
      }).finally(() => { this.busy = null; });
    }
    // only the first visitor waits; later ones get the last answer while a new one is fetched
    if (this.busy && this.clock() - this.good > this.keep) await this.busy;
    return this.clock() - this.good <= this.keep ? this.value : null;
  }
}

export class LiveService {
  private planes: Feed<LivePlane[]>;
  private weather: Feed<LiveWeather | null>;
  constructor(get: Get = getJson, private clock: () => number = Date.now) {
    this.planes = new Feed(AIRCRAFT_URL, 15_000, 60_000, readAircraft, get, clock);
    this.weather = new Feed(WEATHER_URL, 600_000, 3 * 3600_000, readWeather, get, clock);
  }
  async data(): Promise<LiveData> {
    const [planes, weather] = await Promise.all([this.planes.latest(), this.weather.latest()]);
    return { now: this.clock(), planes, weather };
  }
}

let service: LiveService | null = null;
export async function serveLive(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (process.env.LIVE_DATA !== "1" || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return;
  }
  // HEAD only asks whether this server offers live data: no feed is contacted
  if (req.method === "HEAD") { res.writeHead(200, { "Cache-Control": "no-store" }); res.end(); return; }
  const body = JSON.stringify(await (service ??= new LiveService()).data());
  res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(body);
}
