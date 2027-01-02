import { describe, expect, it } from "vitest";
import { readAircraft, readWeather } from "../src/game/live/data";
import { LiveTraffic } from "../src/game/live/liveTraffic";
import { liveSky, sunAt } from "../src/game/live/sky";
import { REAL_PROJECTION } from "../src/game/geo/worlds";
import { baseTheme, cloneTheme } from "../src/game/world/themes";
import { LiveService } from "../src/server/live";
import { LiveFeed } from "../src/game/live/feed";
import { chosenAircraft } from "../src/game/aircraft/catalog";

const plane = { hex: "70a0b1", flight: "BHA611  ", t: "AT75", lat: 28.012, lon: 84.456, alt_baro: 9525, gs: 240, track: 110, baro_rate: -600, seen_pos: 2, category: "A3" };
const metar = [{ obsTime: 1798867800, temp: 15, wdir: "VRB", wspd: 2, visib: 4.35, cover: "FEW", clouds: [{ cover: "FEW", base: 1500 }, { cover: "BKN", base: 9000 }] }];

describe("live feeds", () => {
  it("reads aircraft in metres and seconds", () => {
    const [p] = readAircraft({ ac: [plane] }, 100_000);
    expect(p).toMatchObject({ id: "70a0b1", kind: "turboprop", label: "BHA611 · AT75", at: 98_000, track: 110 });
    expect(p.alt).toBeCloseTo(2903, 0);
    expect(p.speed).toBeCloseTo(123.5, 0);
    expect(p.climb).toBeCloseTo(-3.05, 1);
    expect(readAircraft({ ac: [{ ...plane, alt_baro: "ground" }] }, 0)[0].alt).toBeNull();
  });
  it("leaves out military, hidden, distant, stale and broken entries", () => {
    const bad = [{ dbFlags: 1 }, { dbFlags: 4 }, { dbFlags: 8 }, { lat: 24 }, { lon: 90 }, { seen_pos: 90 }, { gs: "fast" }, { track: undefined }, { alt_baro: null }, { hex: "" }, { lat: Infinity }];
    expect(readAircraft({ ac: [...bad.map((b) => ({ ...plane, ...b })), null, 7, "x"] }, 0)).toEqual([]);
    expect(readAircraft({ ac: [{ ...plane, flight: "<img src=x>" }] }, 0)[0].label).toBe("imgsrcx · AT75");
    expect(() => readAircraft({ error: "busy" }, 0)).toThrow();
  });
  it("reads the airport report", () => {
    const w = readWeather(metar)!;
    expect(w).toMatchObject({ cover: 0.75, windFrom: null, temp: 15, at: 1798867800000 });
    expect(w.base).toBeCloseTo(457, 0);
    expect(w.visibility).toBeCloseTo(7000, -2);
    expect(readWeather([{ ...metar[0], visib: "6+", clouds: [], cover: "CLR", wdir: 250 }])).toMatchObject({ visibility: 10000, cover: 0, base: null, windFrom: 250 });
    expect(readWeather([])).toBeNull();
  });
});

describe("the live service", () => {
  it("asks each feed once per interval, however many people look", async () => {
    let now = 1_000_000, calls = 0;
    const s = new LiveService(async (url) => { calls++; return url.includes("metar") ? metar : { ac: [plane] }; }, () => now);
    const all = await Promise.all(Array.from({ length: 50 }, () => s.data()));
    expect(calls).toBe(2);
    expect(all.every((d) => d.planes?.length === 1 && d.weather?.temp === 15)).toBe(true);
    now += 14_000;
    await s.data();
    expect(calls).toBe(2);
    now += 2000;
    await s.data();
    expect(calls).toBe(3);
  });
  it("keeps the last answer briefly when a feed fails, then says it has none, and asks less often", async () => {
    let now = 1_000_000, ok = true, calls = 0;
    const s = new LiveService(async (url) => { if (url.includes("metar")) return metar; calls++; if (!ok) throw new Error("down"); return { ac: [plane] }; }, () => now);
    await s.data();
    ok = false;
    now += 20_000;
    expect((await s.data()).planes).toHaveLength(1);
    for (let i = 0; i < 300; i++) { now += 2000; await s.data(); }
    expect((await s.data()).planes).toBeNull();
    expect(calls).toBeLessThan(10);
  });
});

describe("live aircraft on screen", () => {
  const first = (now: number, over = {}) => readAircraft({ ac: [{ ...plane, ...over }] }, now);
  const on = (t: LiveTraffic) => t.planes.filter((p) => !p.gone);
  it("fly on along their reported course", () => {
    const t = new LiveTraffic(REAL_PROJECTION);
    t.receive(first(100_000), 100_000);
    const a = { ...on(t)[0] };
    t.update(110_000);
    const b = on(t)[0];
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(1235, -1);
    expect(b.x).toBeGreaterThan(a.x);
    expect(b.y).toBeLessThan(a.y);
    expect(b.pitch).toBeLessThan(0);
  });
  it("slide to a corrected position instead of jumping, and go when nobody hears them", () => {
    const t = new LiveTraffic(REAL_PROJECTION);
    t.receive(first(100_000), 100_000);
    t.update(115_000);
    let last = { ...on(t)[0] };
    t.receive(first(115_000, { lat: 28.0, lon: 84.47, track: 130 }), 115_000);
    for (let ms = 115_000; ms < 125_000; ms += 100) {
      t.update(ms);
      const p = on(t)[0];
      expect(Math.hypot(p.x - last.x, p.z - last.z)).toBeLessThan(75); // 12 m of flight in a tenth of a second, and the correction
      last = { ...p };
    }
    expect(on(t)).toHaveLength(1);
    t.update(200_000);
    expect(on(t)).toHaveLength(0);
  });
  it("has room for a busy sky only", () => {
    const t = new LiveTraffic(REAL_PROJECTION);
    t.receive(Array.from({ length: 200 }, (_, i) => ({ ...first(0)[0], id: String(i), at: 1000 })), 1000);
    expect(on(t)).toHaveLength(40);
  });
});

describe("asking for live data", () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const data = { now: 5_000_000, planes: [], weather: null };
  it("asks only while wanted and seen, every 15 seconds, on the server's clock", async () => {
    let t = 1000, asked = 0, got = 0;
    const f = new LiveFeed(() => { got++; }, async () => { asked++; return data; }, () => t);
    f.update(false, false, false);
    f.update(true, false, true);
    expect([asked, f.planes]).toEqual([0, "waiting"]);
    f.update(true, false, false); await settle();
    f.update(true, false, false); await settle();
    expect([asked, got, f.planes, f.now()]).toEqual([1, 1, "live", 5_000_000]);
    t += 15_000;
    f.update(true, false, false); await settle();
    expect(asked).toBe(2);
    f.update(false, false, false);
    t += 60_000;
    f.update(false, false, false); await settle();
    expect([asked, f.planes]).toEqual([2, "off"]);
  });
  it("gives up on a silent feed after a minute, comes back with it, and never asks again where it isn't offered", async () => {
    let t = 1000, asked = 0, ok = true;
    const f = new LiveFeed(() => {}, async () => { asked++; if (!ok) throw new Error("down"); return data; }, () => t);
    const run = async (s: number) => { for (let i = 0; i < s; i++) { t += 1000; f.update(true, false, false); await settle(); } };
    await run(2);
    ok = false; await run(40);
    expect(f.planes).toBe("live");
    await run(40);
    expect(f.planes).toBe("unavailable");
    ok = true; await run(16);
    expect(f.planes).toBe("live");
    asked = 0;
    const no = new LiveFeed(() => {}, async () => { asked++; return "off"; }, () => t);
    for (let i = 0; i < 50; i++) { t += 1000; no.update(true, true, false); await settle(); }
    expect([asked, no.planes]).toEqual([1, "unavailable"]);
  });
  it("keeps the mountain plane out of the classic world", () => {
    expect(chosenAircraft({ aircraft: "light", mountainPlane: true }, "classic")).toBe("light");
    expect(chosenAircraft({ aircraft: "light", mountainPlane: true }, "real")).toBe("stol");
  });
});

describe("the live sky", () => {
  it("has the sun where it is over Nepal", () => {
    const noon = sunAt(Date.UTC(2026, 5, 21, 6, 24), 84.5, 28);
    expect(noon.elev).toBeCloseTo(85.4, 0);
    expect(sunAt(Date.UTC(2026, 11, 21, 6, 20), 84.5, 28).elev).toBeCloseTo(38.6, 0);
    const rise = sunAt(Date.UTC(2026, 2, 20, 0, 30), 84.5, 28); // about 6:15 in Nepal at the equinox
    expect(Math.abs(rise.elev)).toBeLessThan(2);
    expect(Math.abs(rise.azim - 90)).toBeLessThan(3);
  });
  it("goes through the day without a jump, and is dark at night", () => {
    const out = cloneTheme(baseTheme("noon")), day = Date.UTC(2026, 2, 20);
    let last = null as null | { e: number; n: number; f: number };
    for (let m = 0; m <= 1440; m += 2) {
      liveSky(day + m * 60_000, null, out);
      if (last) { expect(Math.abs(out.sunElev - last.e)).toBeLessThan(3.5); expect(Math.abs(out.night - last.n)).toBeLessThan(0.08); }
      last = { e: out.sunElev, n: out.night, f: out.fogDensity };
    }
    expect(liveSky(Date.UTC(2026, 2, 20, 18, 30), null, out).night).toBe(1);
    expect(liveSky(Date.UTC(2026, 2, 20, 6, 30), null, out).night).toBe(0);
  });
  it("takes clouds and haze from the report, and never changes the themes", () => {
    const before = JSON.stringify(baseTheme("noon")), t = Date.UTC(2026, 2, 20, 6, 30), out = cloneTheme(baseTheme("noon"));
    const clear = liveSky(t, null, out).fogDensity;
    liveSky(t, { at: t, cover: 1, base: 457, visibility: 2000, windFrom: null, wind: 1, temp: 15 }, out);
    expect(out.clouds).toBe(1);
    expect(out.cloudBase).toBe(2600);
    expect(out.fogDensity / clear).toBeCloseTo(3, 1);
    expect(JSON.stringify(baseTheme("noon"))).toBe(before);
  });
});
