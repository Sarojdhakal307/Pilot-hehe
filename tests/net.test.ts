import { describe, expect, it } from "vitest";
import { cleanName, normalizeRoomCode, packState, parseClientMsg, FLAG_RESPAWN, type StateTuple } from "../src/game/net/protocol";
import { ClockSync, SnapshotBuffer, type Pose } from "../src/game/net/interp";

const st = (x: number, flags = 0): StateTuple => [x, 1000, 0, 0, 0, 0, 1, 200, 0.8, flags];
const pose = (): Pose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speed: 0, throttle: 0, flags: 0 });

describe("protocol parsing", () => {
  it("accepts well-formed messages", () => {
    expect(parseClientMsg('{"t":"ping","c":12.5}')).toEqual({ t: "ping", c: 12.5 });
    expect(parseClientMsg('{"t":"join","code":"abcd"}')).toEqual({ t: "join", code: "ABCD" });
    expect(parseClientMsg(JSON.stringify({ t: "create", mode: "race", course: "phewa", laps: 9, start: "kathmandu", isPublic: true })))
      .toEqual({ t: "create", mode: "race", course: "phewa", laps: 5, start: "kathmandu", isPublic: true, difficulty: "pilot", teams: false, missiles: 4 });
    expect(parseClientMsg(JSON.stringify({ t: "st", ts: 1, d: st(5) }))).toEqual({ t: "st", ts: 1, d: st(5) });
    expect(parseClientMsg(JSON.stringify({ t: "chat", text: "  hi\u0007 there " }))).toEqual({ t: "chat", text: "hi  there" });
  });
  it("rejects malformed or hostile input", () => {
    for (const raw of [
      "", "null", "[]", "{", '{"t":"nope"}', '{"t":"ping"}', '{"t":"join","code":"ABCI"}', '{"t":"join","code":"ABCDE"}',
      JSON.stringify({ t: "create", mode: "race", course: "atlantis", laps: 1, start: "kathmandu", isPublic: true }),
      JSON.stringify({ t: "st", ts: 1, d: [1, 2, 3] }),
      JSON.stringify({ t: "st", ts: 1, d: [1e9, 0, 0, 0, 0, 0, 1, 0, 0, 0] }),
      JSON.stringify({ t: "st", ts: 1, d: [0, 0, 0, 0, 0, 0, 1, 5000, 0, 0] }),
      JSON.stringify({ t: "st", ts: 1, d: [0, 0, 0, 0, 0, 0, 1, 0, 2, 0] }),
      JSON.stringify({ t: "chat", text: "   " }),
      "x".repeat(5000),
    ]) expect(parseClientMsg(raw), raw.slice(0, 40)).toBeNull();
  });
  it("normalises room codes and names", () => {
    expect(normalizeRoomCode(" wxyz ")).toBe("WXYZ");
    expect(normalizeRoomCode("AB1D")).toBeNull();
    expect(cleanName("  Sherpa   Ace ")).toBe("Sherpa Ace");
    expect(cleanName("नेपाली")).toBe("नेपाली");
    expect(cleanName("a")).toBeNull();
    expect(cleanName("<script>")).toBeNull();
    expect(cleanName("x".repeat(17))).toBeNull();
  });
  it("packs states compactly", () => {
    expect(packState([1.234, 2.25, 3, 0.123456, 0, 0, 0.99999, 211.06, 0.756, 3])).toEqual([1.2, 2.3, 3, 0.1235, 0, 0, 1, 211.1, 0.76, 3]);
  });
});

describe("snapshot interpolation", () => {
  it("blends between the bracketing samples", () => {
    const b = new SnapshotBuffer();
    b.push(1000, st(0));
    b.push(1050, st(10));
    const p = pose();
    expect(b.sample(1025, p)).toBe(true);
    expect(p.x).toBeCloseTo(5);
    b.sample(900, p);
    expect(p.x).toBe(0);
  });
  it("ignores stale and duplicate samples", () => {
    const b = new SnapshotBuffer();
    b.push(1000, st(0));
    b.push(1050, st(10));
    b.push(1020, st(99));
    expect(b.size).toBe(2);
    expect(b.latest!.d[0]).toBe(10);
  });
  it("never blends across a respawn teleport", () => {
    const b = new SnapshotBuffer();
    b.push(1000, st(0));
    b.push(1050, st(50000, FLAG_RESPAWN));
    const p = pose();
    b.sample(1010, p);
    expect(p.x).toBe(0);
    b.sample(1040, p);
    expect(p.x).toBe(50000);
  });
  it("extrapolates briefly, then holds", () => {
    const b = new SnapshotBuffer();
    b.push(1000, st(0));
    b.push(1050, st(10));
    const p = pose();
    b.sample(1100, p);
    expect(p.x).toBeCloseTo(20, 0);
    b.sample(5000, p);
    expect(p.x).toBeLessThan(80);
  });
});

describe("clock sync", () => {
  it("prefers low-latency samples", () => {
    const c = new ClockSync();
    // true offset +5000 ms; one slow sample with asymmetric delay
    c.add(0, 5000 + 20, 40);
    c.add(100, 5000 + 100 + 300, 700);
    c.add(1000, 5000 + 1000 + 10, 1020);
    c.add(2000, 5000 + 2000 + 15, 2030);
    expect(Math.abs(c.serverNow(0) - 5000)).toBeLessThan(40);
  });
});
