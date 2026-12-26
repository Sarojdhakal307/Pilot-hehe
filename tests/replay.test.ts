import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  TAPE_HZ, TAPE_SECONDS, TF_AB, TapeRecorder, decodeTape, emptyPose, encodeTape, listReplays, loadReplay, deleteReplay,
  replaysToDrop, saveReplay, tapeDuration, tapePose, tapeSamples, REPLAY_BUDGET, MAX_REPLAYS, type ReplayMeta,
} from "../src/game/replay/tape";

const DT = 1 / 60;

/** Flies `seconds` east at 100 m/s, 60 frames a second. */
function fly(rec: TapeRecorder, seconds: number, from = 0): number {
  let t = from;
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i++) {
    rec.sample(DT, t * 100, 1000, 0, 0, 0, 0, 1, 100, 0.8, t > 5 ? TF_AB : 0);
    t += DT;
  }
  return t;
}

class MemStorage {
  data = new Map<string, string>();
  limit = Infinity;
  get length() { return this.data.size; }
  key(i: number) { return [...this.data.keys()][i] ?? null; }
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) {
    const used = [...this.data.entries()].reduce((s, [kk, vv]) => s + (kk === k ? 0 : vv.length), 0);
    if (used + v.length > this.limit) throw new Error("QuotaExceededError");
    this.data.set(k, v);
  }
  removeItem(k: string) { this.data.delete(k); }
  clear() { this.data.clear(); }
}

describe("tape recorder", () => {
  it("keeps 20 samples a second, whatever the frame rate", () => {
    const rec = new TapeRecorder();
    fly(rec, 10);
    expect(rec.samples).toBeGreaterThanOrEqual(10 * TAPE_HZ);
    expect(rec.samples).toBeLessThanOrEqual(10 * TAPE_HZ + 2);
    const slow = new TapeRecorder();
    for (let i = 0; i < 10 * 24; i++) slow.sample(1 / 24, i, 0, 0, 0, 0, 0, 1, 50, 0.5, 0);
    expect(Math.abs(slow.samples - 10 * TAPE_HZ)).toBeLessThanOrEqual(2);
  });

  it("writes one sample after a long hitch, not a burst", () => {
    const rec = new TapeRecorder();
    rec.sample(DT, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0);
    rec.sample(2, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0);
    expect(rec.samples).toBe(2);
  });

  it("keeps only the last five minutes, oldest first", () => {
    const rec = new TapeRecorder();
    fly(rec, TAPE_SECONDS + 60);
    expect(rec.samples).toBe(TAPE_SECONDS * TAPE_HZ);
    const tape = rec.snapshot()!;
    expect(tapeSamples(tape)).toBe(TAPE_SECONDS * TAPE_HZ);
    expect(tapeDuration(tape)).toBeCloseTo(TAPE_SECONDS - 1 / TAPE_HZ, 3);
    // x grows with time, so the copy out of the ring must be in order
    for (let i = 3; i < tape.pos.length; i += 3) expect(tape.pos[i]).toBeGreaterThan(tape.pos[i - 3]);
    // the first kept sample is about a minute in
    expect(tape.pos[0] / 100).toBeGreaterThan(59);
    expect(tape.pos[0] / 100).toBeLessThan(61);
  });

  it("places events on the timeline and drops those older than the tape", () => {
    const rec = new TapeRecorder();
    fly(rec, 2);
    rec.mark("gate");
    let t = fly(rec, 3, 2);
    rec.mark("crash");
    rec.markNext("respawn");
    t = fly(rec, 1, t);
    const tape = rec.snapshot()!;
    const [gate, crash, respawn] = tape.events;
    expect(gate.k).toBe("gate");
    // an event sits on the latest sample: at most one sample early
    expect(Math.abs(gate.t - 2)).toBeLessThanOrEqual(1 / TAPE_HZ + 1e-6);
    expect(crash.k).toBe("crash");
    expect(Math.abs(crash.t - 5)).toBeLessThanOrEqual(1 / TAPE_HZ + 1e-6);
    expect(respawn.k).toBe("respawn");
    expect(respawn.t).toBeGreaterThan(crash.t);
    // fly long enough for the ring to wrap: the old gate is gone
    for (let i = 0; i < 70; i++) { rec.mark("boom"); t = fly(rec, 5, t); }
    const later = rec.snapshot()!;
    expect(later.events.every((e) => e.t >= 0 && e.t <= tapeDuration(later))).toBe(true);
    expect(later.events.some((e) => e.k === "gate")).toBe(false);
  });

  it("is too short to replay under a second", () => {
    const rec = new TapeRecorder();
    fly(rec, 0.5);
    expect(rec.snapshot()).toBeNull();
    rec.clear();
    expect(rec.samples).toBe(0);
  });
});

describe("tape playback", () => {
  const rec = new TapeRecorder();
  fly(rec, 10);
  const tape = rec.snapshot()!;

  it("interpolates position and keeps speed, throttle and flags", () => {
    const p = tapePose(tape, 2.525, emptyPose());
    expect(p.x).toBeCloseTo(252.5, 0);
    expect(p.y).toBeCloseTo(1000, 3);
    expect(p.speed).toBeCloseTo(100, 1);
    expect(p.throttle).toBeCloseTo(0.8, 1);
    expect(p.vx).toBeCloseTo(100, 0);
    expect(p.flags & TF_AB).toBe(0);
    expect(tapePose(tape, 8, emptyPose()).flags & TF_AB).toBe(TF_AB);
    expect(Math.hypot(p.qx, p.qy, p.qz, p.qw)).toBeCloseTo(1, 5);
  });

  it("clamps to the ends", () => {
    expect(tapePose(tape, -5, emptyPose()).x).toBeCloseTo(0, 3);
    expect(tapePose(tape, 999, emptyPose()).x).toBeCloseTo(tape.pos[tape.pos.length - 3], 3);
  });
});

describe("tape encoding", () => {
  it("round-trips", () => {
    const rec = new TapeRecorder();
    fly(rec, 4);
    rec.mark("land");
    const tape = rec.snapshot()!;
    const back = decodeTape(encodeTape(tape))!;
    expect(back).not.toBeNull();
    expect(Array.from(back.pos)).toEqual(Array.from(tape.pos));
    expect(Array.from(back.rot)).toEqual(Array.from(tape.rot));
    expect(Array.from(back.spd)).toEqual(Array.from(tape.spd));
    expect(Array.from(back.thr)).toEqual(Array.from(tape.thr));
    expect(Array.from(back.flg)).toEqual(Array.from(tape.flg));
    expect(back.events).toEqual([{ k: "land", t: tape.events[0].t }]);
  });

  it("rejects damaged or foreign data", () => {
    const rec = new TapeRecorder();
    fly(rec, 2);
    const text = encodeTape(rec.snapshot()!);
    expect(decodeTape(text.slice(0, -8))).toBeNull();
    expect(decodeTape("not base64 at all!!!!!!!!!")).toBeNull();
    expect(decodeTape(42)).toBeNull();
    expect(decodeTape(btoa("x".repeat(64)))).toBeNull();
  });

  it("stays small: a full five-minute tape fits the budget several times", () => {
    const rec = new TapeRecorder();
    fly(rec, TAPE_SECONDS);
    const text = encodeTape(rec.snapshot()!);
    expect(text.length).toBeLessThan(200_000);
    expect(Math.floor(REPLAY_BUDGET / text.length)).toBeGreaterThanOrEqual(7);
  });
});

describe("saved replays", () => {
  const meta = (id: string, at: number, size: number): ReplayMeta => ({ id, at, size, mode: "free", label: "x", aircraft: "fighter", duration: 10 });

  it("drops the oldest to fit the budget and the count limit", () => {
    const list = [meta("a", 1, 600_000), meta("b", 2, 600_000), meta("c", 3, 100_000)];
    expect(replaysToDrop(list, 200_000)).toEqual([]);
    expect(replaysToDrop(list, 500_000)).toEqual(["a"]);
    expect(replaysToDrop(list, 1_450_000)).toEqual(["a", "b", "c"]);
    const many = Array.from({ length: MAX_REPLAYS }, (_, i) => meta(`m${i}`, i, 10));
    expect(replaysToDrop(many, 10)).toEqual(["m0"]);
  });

  let store: MemStorage;
  beforeEach(() => {
    store = new MemStorage();
    (globalThis as { localStorage?: unknown }).localStorage = store;
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  const tapeOf = (seconds: number) => { const r = new TapeRecorder(); fly(r, seconds); return r.snapshot()!; };
  const info = { at: 1, mode: "race", label: "Phewa Sprint", aircraft: "fighter", paint: "himal" };

  it("saves, lists, loads and deletes", () => {
    const res = saveReplay(tapeOf(5), info);
    expect(res.ok).toBe(true);
    const list = listReplays();
    expect(list).toHaveLength(1);
    expect(list[0].label).toBe("Phewa Sprint");
    expect(list[0].duration).toBeCloseTo(5, 0);
    expect(loadReplay(list[0].id)).not.toBeNull();
    deleteReplay(list[0].id);
    expect(listReplays()).toHaveLength(0);
    expect(store.length).toBe(1); // only the (empty) index is left
  });

  it("never goes over the budget", () => {
    for (let i = 0; i < 12; i++) expect(saveReplay(tapeOf(TAPE_SECONDS), { ...info, at: i }).ok).toBe(true);
    const used = listReplays().reduce((s, m) => s + m.size, 0);
    expect(used).toBeLessThanOrEqual(REPLAY_BUDGET);
    expect(listReplays().length).toBeGreaterThanOrEqual(7);
    // what the index lists is exactly what is stored
    const keys = [...store.data.keys()].filter((k) => k.startsWith("himaljet:replay:")).length;
    expect(keys).toBe(listReplays().length);
  });

  it("fails cleanly when the browser's storage is full", () => {
    store.limit = 5_000;
    const res = saveReplay(tapeOf(30), info);
    expect(res).toEqual({ ok: false, reason: "storage" });
    expect([...store.data.keys()].filter((k) => k.startsWith("himaljet:replay:"))).toHaveLength(0);
  });

  it("ignores a tampered index", () => {
    store.setItem("himaljet:replays", JSON.stringify([{ id: "../../x", at: 1, size: 1, duration: 1, mode: "free", label: "x", aircraft: "fighter" }, "junk"]));
    expect(listReplays()).toEqual([]);
    store.setItem("himaljet:replays", "{not json");
    expect(listReplays()).toEqual([]);
  });
});
