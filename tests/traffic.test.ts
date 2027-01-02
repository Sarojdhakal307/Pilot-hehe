import { describe, expect, it } from "vitest";
import { REAL_PROJECTION } from "../src/game/geo/worlds";
import { realRunways } from "../src/game/world/runway";
import { TRAFFIC_CYCLE, TrafficSchedule, type TrafficPlane } from "../src/game/traffic/schedule";

const runways = realRunways(REAL_PROJECTION);
const make = () => new TrafficSchedule(REAL_PROJECTION, runways);
const copy = (p: TrafficPlane[]) => p.map((t) => ({ ...t }));

describe("simulated air traffic", () => {
  it("is the same for everyone at the same moment", () => {
    const a = make(), b = make(), t = 1_790_000_123_456;
    for (let k = 0; k < 500; k++) a.update(t - 250_000 + k * 500); // one player has been here a while
    a.update(t);
    b.update(t);
    expect(copy(a.planes)).toEqual(copy(b.planes));
    b.update(t + TRAFFIC_CYCLE * 1000);
    b.planes.forEach((p, i) => { expect(p.x).toBeCloseTo(a.planes[i].x, 2); expect(p.y).toBeCloseTo(a.planes[i].y, 2); });
  });

  it("finishes every track within its period", () => {
    for (const t of make().tracks) {
      expect(TRAFFIC_CYCLE % (t.spec.period ?? TRAFFIC_CYCLE)).toBe(0);
      expect(t.duration).toBeLessThan(t.spec.period ?? TRAFFIC_CYCLE);
    }
  });

  it("moves smoothly, without jumps or aerobatics", () => {
    const s = make();
    s.update(0);
    let prev = copy(s.planes);
    const worst = { step: 0, climb: 0, bank: 0, pitch: 0, bad: 0 };
    for (let t = 0.5; t < TRAFFIC_CYCLE; t += 0.5) {
      s.update(t * 1000);
      s.planes.forEach((p, i) => {
        const q = prev[i];
        if (!Number.isFinite(p.x + p.y + p.z + p.heading + p.pitch + p.bank)) worst.bad++;
        // the next turn of a track that leaves the area starts at its far end
        if (!p.gone && !q.gone) {
          worst.step = Math.max(worst.step, Math.hypot(p.x - q.x, p.z - q.z));
          worst.climb = Math.max(worst.climb, Math.abs(p.y - q.y));
          worst.bank = Math.max(worst.bank, Math.abs(p.bank));
          worst.pitch = Math.max(worst.pitch, Math.abs(p.pitch));
        }
      });
      prev = copy(s.planes);
    }
    expect(worst.bad).toBe(0);
    expect(worst.step).toBeLessThan(125); // 250 m/s
    expect(worst.climb).toBeLessThan(12);
    expect(worst.bank).toBeLessThan(0.55);
    expect(worst.pitch).toBeLessThan(0.25);
  });

  it("uses each runway one at a time, and keeps apart in the air", () => {
    const s = make(), last = new Map<string, { id: number; t: number }>(), close: string[] = [];
    let gap = Infinity;
    for (let t = 0; t < TRAFFIC_CYCLE; t += 1) {
      s.update(t * 1000);
      for (const r of runways) for (const p of s.planes) {
        const sin = Math.sin(r.heading), cos = Math.cos(r.heading), dx = p.x - r.x, dz = p.z - r.z;
        const on = !p.gone && Math.abs(dx * sin - dz * cos) < r.length / 2 && Math.abs(dx * cos + dz * sin) < r.width / 2 && p.y < r.level + 120;
        if (!on) continue;
        const was = last.get(r.id);
        if (was && was.id !== p.id) gap = Math.min(gap, t - was.t); // from one clearing it to the next entering
        last.set(r.id, { id: p.id, t });
      }
      for (let i = 0; i < s.planes.length; i++) for (let j = i + 1; j < s.planes.length; j++) {
        const a = s.planes[i], b = s.planes[j];
        if (a.gone || b.gone || a.ground || b.ground) continue;
        if (Math.hypot(a.x - b.x, a.z - b.z) < 600 && Math.abs(a.y - b.y) < 100) close.push(`${a.label} / ${b.label} at ${t} s`);
      }
    }
    expect(gap).toBeGreaterThan(30);
    expect(close).toEqual([]);
  });
});
