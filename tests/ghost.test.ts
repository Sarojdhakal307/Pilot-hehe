import { describe, expect, it } from "vitest";
import { GhostRecorder, GHOST_HZ, decodeGhost, encodeGhost, ghostPose, pruneGhosts, splitDelta, type GhostPose } from "../src/game/race/ghost";

function record(seconds: number) {
  const rec = new GhostRecorder();
  // a jet flying +x at 200 m/s, yawing slowly; frames at an uneven ~60 fps
  for (let t = 0; t <= seconds * 1000; t += 16.7) {
    const yaw = t / 20000;
    rec.sample(t, t * 0.2, 1500, -t * 0.05, 0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
  }
  return rec;
}

describe("ghost recording", () => {
  it("keeps one sample per 100 ms of race time", () => {
    const rec = record(10);
    expect(rec.samples).toBe(10 * GHOST_HZ); // the last frame lands just before 10 s
  });
  it("ignores time before the start", () => {
    const rec = new GhostRecorder();
    rec.sample(-500, 0, 0, 0, 0, 0, 0, 1);
    expect(rec.samples).toBe(0);
  });
  it("round-trips through the compact encoding", () => {
    const g = record(30).finish("phewa", 3, 30000, [10000, 20000, 30000])!;
    const text = encodeGhost(g);
    expect(text.length).toBeLessThan(301 * 20 * 1.4 + 100); // ~20 bytes a sample, base64
    const back = decodeGhost("phewa", 3, text)!;
    expect(back.timeMs).toBe(30000);
    expect(back.splits).toEqual([10000, 20000, 30000]);
    expect(back.pos).toEqual(g.pos);
    expect(back.rot).toEqual(g.rot);
  });
  it("rejects damaged or foreign data", () => {
    expect(decodeGhost("phewa", 1, "nope")).toBeNull();
    expect(decodeGhost("phewa", 1, 42)).toBeNull();
    const text = encodeGhost(record(5).finish("phewa", 1, 5000, [5000])!);
    expect(decodeGhost("phewa", 1, text.slice(0, -8))).toBeNull();
  });
});

describe("ghost playback", () => {
  const g = record(20).finish("valley", 2, 20000, [5000, 12000, 20000])!;
  const out: GhostPose = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };
  it("interpolates between samples", () => {
    expect(ghostPose(g, 5050, out)).toBe(true);
    expect(Math.abs(out.x - 5050 * 0.2)).toBeLessThan(0.01);
    expect(out.y).toBeCloseTo(1500);
    expect(Math.hypot(out.qx, out.qy, out.qz, out.qw)).toBeCloseTo(1, 5);
  });
  it("has no pose before the start or after the end", () => {
    expect(ghostPose(g, -1, out)).toBe(false);
    expect(ghostPose(g, 60000, out)).toBe(false);
  });
  it("gives split deltas against the ghost (negative = ahead)", () => {
    expect(splitDelta(g, 1, 4800)).toBe(-200);
    expect(splitDelta(g, 2, 12500)).toBe(500);
    expect(splitDelta(g, 9, 1000)).toBeNull();
    expect(splitDelta(null, 1, 1000)).toBeNull();
  });
});

describe("ghost storage budget", () => {
  it("drops the oldest ghosts first and never the one just saved", () => {
    const all = { a: { at: 1, g: "x".repeat(400) }, b: { at: 2, g: "x".repeat(400) }, c: { at: 3, g: "x".repeat(400) } };
    const kept = pruneGhosts(all, "a", 900);
    expect(Object.keys(kept).sort()).toEqual(["a", "c"]);
  });
});
