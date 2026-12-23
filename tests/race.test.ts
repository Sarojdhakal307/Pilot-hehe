import { describe, expect, it } from "vitest";
import { loadServerTerrain, serverCourse } from "../src/server/game/terrain";
import {
  COURSES, COURSE_IDS, GATE_RADIUS, RaceTracker, courseMinTimeMs, crossGate, gateIndexFor, gridSlot, lapFor, respawnPoint, type BuiltCourse,
} from "../src/game/race/courses";

const hf = loadServerTerrain();

/** A flight path through every gate in order: 150 m before and after each ring. */
function racingLine(c: BuiltCourse): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [[c.start.x, c.start.y, c.start.z]];
  for (let k = 0; k < c.total; k++) {
    const g = c.gates[gateIndexFor(c, k)];
    pts.push([g.x - g.nx * 150, g.y, g.z - g.nz * 150], [g.x + g.nx * 150, g.y, g.z + g.nz * 150]);
  }
  return pts;
}

describe("race courses on the real terrain", () => {
  for (const id of COURSE_IDS) {
    it(`${id}: gates clear the ground and the line is flyable`, () => {
      const c = serverCourse(id, COURSES[id].defaultLaps);
      expect(c.gates.length).toBe(COURSES[id].gates.length);
      expect(c.total).toBe(COURSES[id].loop ? c.gates.length * c.laps + 1 : c.gates.length);
      for (const g of c.gates) {
        expect(g.y - GATE_RADIUS).toBeGreaterThan(hf.heightAt(g.x, g.z) + 50);
        expect(Math.hypot(g.nx, g.nz)).toBeCloseTo(1, 5);
      }
      // the start sits behind gate 0 and points through it
      expect(crossGate(c.start.x, c.start.y, c.start.z, c.gates[0].x + c.gates[0].nx * 50, c.gates[0].y, c.gates[0].z + c.gates[0].nz * 50, c.gates[0])).not.toBeNull();
      expect(c.medals.gold).toBeLessThan(c.medals.silver);
      expect(c.medals.silver).toBeLessThan(c.medals.bronze);
      // the API's anti-cheat floor must stay below any time a real jet could fly
      expect(courseMinTimeMs(COURSES[id], c.laps)).toBeLessThan(c.medals.gold * 1000 * 0.6);
      for (let s = 0; s < 8; s++) {
        const p = gridSlot(c, s);
        expect(p.y).toBeGreaterThan(hf.heightAt(p.x, p.z) + 40);
      }
    });
  }

  it("the tracker counts every gate in order along the racing line", () => {
    const c = serverCourse("phewa", 2);
    const tr = new RaceTracker(c);
    const line = racingLine(c);
    for (let i = 1; i < line.length; i++) tr.advance(...line[i - 1], i - 1, ...line[i], i);
    expect(tr.finished).toBe(true);
    expect(tr.k).toBe(c.total);
    expect(tr.passTimes).toHaveLength(c.total);
    for (let i = 1; i < tr.passTimes.length; i++) expect(tr.passTimes[i]).toBeGreaterThan(tr.passTimes[i - 1]);
    expect(lapFor(c, c.gates.length + 1)).toBe(2);
  });

  it("skipping a gate or flying through backwards doesn't count", () => {
    const c = serverCourse("kaligandaki", 1);
    const tr = new RaceTracker(c);
    const g0 = c.gates[0], g1 = c.gates[1];
    // straight to gate 1, missing gate 0
    tr.advance(g1.x - g1.nx * 200, g1.y, g1.z - g1.nz * 200, 0, g1.x + g1.nx * 200, g1.y, g1.z + g1.nz * 200, 1);
    expect(tr.k).toBe(0);
    // gate 0 the wrong way round
    tr.advance(g0.x + g0.nx * 200, g0.y, g0.z + g0.nz * 200, 2, g0.x - g0.nx * 200, g0.y, g0.z - g0.nz * 200, 3);
    expect(tr.k).toBe(0);
    // gate 0 but far outside the ring
    tr.advance(g0.x - g0.nx * 200, g0.y + 400, g0.z - g0.nz * 200, 4, g0.x + g0.nx * 200, g0.y + 400, g0.z + g0.nz * 200, 5);
    expect(tr.k).toBe(0);
    tr.advance(g0.x - g0.nx * 200, g0.y, g0.z - g0.nz * 200, 6, g0.x + g0.nx * 200, g0.y, g0.z + g0.nz * 200, 7);
    expect(tr.k).toBe(1);
    expect(tr.passTimes[0]).toBeCloseTo(6.5, 5);
  });

  it("respawns just past the last gate cleared, facing the next", () => {
    const c = serverCourse("valley", 2);
    expect(respawnPoint(c, 0)).toEqual(c.start);
    const r = respawnPoint(c, 3);
    const last = c.gates[2], next = c.gates[3];
    expect(Math.hypot(r.x - last.x, r.z - last.z)).toBeCloseTo(250, 0);
    const hx = Math.sin(r.heading), hz = -Math.cos(r.heading);
    const dx = next.x - last.x, dz = next.z - last.z, l = Math.hypot(dx, dz);
    expect(hx * dx / l + hz * dz / l).toBeGreaterThan(0.999);
  });
});
