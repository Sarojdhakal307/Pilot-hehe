// Flight replays: compact state samples and events, never video. The recorder keeps the last few
// minutes of a flight in fixed-size ring buffers (no allocation per frame); a finished flight can be
// saved in this browser only, within a size budget. Replays never go to the server.

/** Samples per second. Playback interpolates between them, so 20 Hz looks smooth even in slow motion. */
export const TAPE_HZ = 20;
/** The recorder keeps the last 5 minutes of a flight. */
export const TAPE_SECONDS = 300;
const CAP = TAPE_SECONDS * TAPE_HZ;
const FORMAT = 1;
/** Bytes per sample: position 3×f32, rotation 4×i16, speed u16 (0.1 m/s), throttle u8, flags u8. */
const SAMPLE_BYTES = 12 + 8 + 2 + 1 + 1;

export const TF_AB = 1, TF_GEAR = 2, TF_GROUND = 4;

export const TAPE_EVENTS = ["crash", "respawn", "gate", "finish", "land", "boom", "place"] as const;
export type TapeEventKind = (typeof TAPE_EVENTS)[number];
export interface TapeEvent {
  /** Seconds from the start of the tape. */
  t: number;
  k: TapeEventKind;
}

export interface Tape {
  hz: number;
  /** x, y, z per sample (metres). */
  pos: Float32Array;
  /** Quaternion x, y, z, w per sample, scaled to ±32767. */
  rot: Int16Array;
  /** Speed per sample, in 0.1 m/s. */
  spd: Uint16Array;
  /** Throttle per sample, 0..255. */
  thr: Uint8Array;
  /** TF_* flags per sample. */
  flg: Uint8Array;
  events: TapeEvent[];
}

export const tapeSamples = (t: Tape) => t.pos.length / 3;
export const tapeDuration = (t: Tape) => Math.max(0, (tapeSamples(t) - 1) / t.hz);

const q16 = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));

/** Records the flight as it is flown. `sample` is cheap enough to call every frame. */
export class TapeRecorder {
  private pos = new Float32Array(CAP * 3);
  private rot = new Int16Array(CAP * 4);
  private spd = new Uint16Array(CAP);
  private thr = new Uint8Array(CAP);
  private flg = new Uint8Array(CAP);
  /** Next write slot, and how many slots hold samples. */
  private head = 0;
  private count = 0;
  /** Samples written since the last clear (the ring index of sample 0 moves once the ring is full). */
  private written = 0;
  private acc = 0;
  private events: Array<{ n: number; k: TapeEventKind }> = [];

  get samples(): number {
    return this.count;
  }

  /** Seconds held. */
  get duration(): number {
    return Math.max(0, (this.count - 1) / TAPE_HZ);
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
    this.written = 0;
    this.acc = 0;
    this.events.length = 0;
  }

  /** Adds `dt` seconds of flight; writes a sample each 1/TAPE_HZ s (the first call writes one at once). */
  sample(dt: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number, speed: number, throttle: number, flags: number): void {
    if (this.written > 0) {
      this.acc += dt;
      if (this.acc < 1 / TAPE_HZ) return;
      this.acc -= 1 / TAPE_HZ;
      // a long hitch would otherwise write a burst of identical samples
      if (this.acc > 1 / TAPE_HZ) this.acc = 0;
    }
    const i = this.head, p = i * 3, r = i * 4;
    this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
    this.rot[r] = q16(qx); this.rot[r + 1] = q16(qy); this.rot[r + 2] = q16(qz); this.rot[r + 3] = q16(qw);
    this.spd[i] = Math.max(0, Math.min(65535, Math.round(speed * 10)));
    this.thr[i] = Math.max(0, Math.min(255, Math.round(throttle * 255)));
    this.flg[i] = flags;
    this.head = (i + 1) % CAP;
    this.count = Math.min(CAP, this.count + 1);
    this.written++;
  }

  /** Marks an event at the latest sample. */
  mark(k: TapeEventKind): void {
    if (this.written > 0) this.push(this.written - 1, k);
  }

  /** Marks an event at the next sample (a respawn: the jet appears where that sample puts it). */
  markNext(k: TapeEventKind): void {
    this.push(this.written, k);
  }

  private push(n: number, k: TapeEventKind): void {
    this.events.push({ n, k });
    // events older than the ring are dropped (cheaply, now and then)
    if (this.events.length > 64 && this.events[0].n < this.written - this.count) {
      const first = this.written - this.count;
      this.events = this.events.filter((e) => e.n >= first);
    }
  }

  /** A copy of what is held, oldest sample first. Null when under a second was recorded. */
  snapshot(): Tape | null {
    const n = this.count;
    if (n < TAPE_HZ) return null;
    const start = (this.head - n + CAP) % CAP;
    const tape: Tape = {
      hz: TAPE_HZ,
      pos: new Float32Array(n * 3), rot: new Int16Array(n * 4),
      spd: new Uint16Array(n), thr: new Uint8Array(n), flg: new Uint8Array(n), events: [],
    };
    // copy in at most two runs (the ring wraps once)
    const first = Math.min(n, CAP - start), rest = n - first;
    tape.pos.set(this.pos.subarray(start * 3, (start + first) * 3), 0);
    tape.rot.set(this.rot.subarray(start * 4, (start + first) * 4), 0);
    tape.spd.set(this.spd.subarray(start, start + first), 0);
    tape.thr.set(this.thr.subarray(start, start + first), 0);
    tape.flg.set(this.flg.subarray(start, start + first), 0);
    if (rest > 0) {
      tape.pos.set(this.pos.subarray(0, rest * 3), first * 3);
      tape.rot.set(this.rot.subarray(0, rest * 4), first * 4);
      tape.spd.set(this.spd.subarray(0, rest), first);
      tape.thr.set(this.thr.subarray(0, rest), first);
      tape.flg.set(this.flg.subarray(0, rest), first);
    }
    const s0 = this.written - n;
    for (const e of this.events) if (e.n >= s0 && e.n < this.written) tape.events.push({ t: (e.n - s0) / TAPE_HZ, k: e.k });
    return tape;
  }
}

export interface TapePose {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  /** Velocity (m/s) from the neighbouring samples. */
  vx: number; vy: number; vz: number;
  speed: number;
  throttle: number;
  flags: number;
}

export const emptyPose = (): TapePose => ({ x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, speed: 0, throttle: 0, flags: 0 });

/** The pose `t` seconds into the tape (clamped to its ends): position lerped, rotation nlerped. */
export function tapePose(tape: Tape, t: number, out: TapePose): TapePose {
  const n = tapeSamples(tape);
  if (n < 2) return out;
  const f = Math.max(0, Math.min(n - 1, t * tape.hz));
  const i0 = Math.min(n - 2, Math.floor(f)), j = i0 + 1, a = f - i0;
  const p = tape.pos, r = tape.rot;
  out.x = p[i0 * 3] + (p[j * 3] - p[i0 * 3]) * a;
  out.y = p[i0 * 3 + 1] + (p[j * 3 + 1] - p[i0 * 3 + 1]) * a;
  out.z = p[i0 * 3 + 2] + (p[j * 3 + 2] - p[i0 * 3 + 2]) * a;
  let x0 = r[i0 * 4], y0 = r[i0 * 4 + 1], z0 = r[i0 * 4 + 2], w0 = r[i0 * 4 + 3];
  const x1 = r[j * 4], y1 = r[j * 4 + 1], z1 = r[j * 4 + 2], w1 = r[j * 4 + 3];
  if (x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1 < 0) { x0 = -x0; y0 = -y0; z0 = -z0; w0 = -w0; }
  const qx = x0 + (x1 - x0) * a, qy = y0 + (y1 - y0) * a, qz = z0 + (z1 - z0) * a, qw = w0 + (w1 - w0) * a;
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  out.qx = qx / len; out.qy = qy / len; out.qz = qz / len; out.qw = qw / len;
  const k = tape.hz;
  out.vx = (p[j * 3] - p[i0 * 3]) * k;
  out.vy = (p[j * 3 + 1] - p[i0 * 3 + 1]) * k;
  out.vz = (p[j * 3 + 2] - p[i0 * 3 + 2]) * k;
  out.speed = (tape.spd[i0] + (tape.spd[j] - tape.spd[i0]) * a) / 10;
  out.throttle = (tape.thr[i0] + (tape.thr[j] - tape.thr[i0]) * a) / 255;
  out.flags = tape.flg[a < 0.5 ? i0 : j];
  return out;
}

// ---------------------------------------------------------------- encoding (base64 of a small binary)

export const tapeBytes = (t: Tape) => 16 + t.events.length * 5 + tapeSamples(t) * SAMPLE_BYTES;

export function encodeTape(t: Tape): string {
  const n = tapeSamples(t), ne = t.events.length;
  const buf = new ArrayBuffer(tapeBytes(t));
  const dv = new DataView(buf);
  dv.setUint32(0, FORMAT, true);
  dv.setUint32(4, t.hz, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, ne, true);
  let o = 16;
  for (const e of t.events) {
    dv.setUint32(o, Math.max(0, Math.round(e.t * 1000)), true);
    dv.setUint8(o + 4, Math.max(0, TAPE_EVENTS.indexOf(e.k)));
    o += 5;
  }
  for (let i = 0; i < n * 3; i++) { dv.setFloat32(o, t.pos[i], true); o += 4; }
  for (let i = 0; i < n * 4; i++) { dv.setInt16(o, t.rot[i], true); o += 2; }
  for (let i = 0; i < n; i++) { dv.setUint16(o, t.spd[i], true); o += 2; }
  new Uint8Array(buf, o, n).set(t.thr); o += n;
  new Uint8Array(buf, o, n).set(t.flg);
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Decodes a stored replay; null for anything damaged or of an unknown format. */
export function decodeTape(text: unknown): Tape | null {
  if (typeof text !== "string" || text.length < 24 || text.length > 4_000_000) return null;
  try {
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    if (dv.getUint32(0, true) !== FORMAT) return null;
    const hz = dv.getUint32(4, true), n = dv.getUint32(8, true), ne = dv.getUint32(12, true);
    if (hz < 1 || hz > 120 || n < 2 || n > CAP || ne > 10_000 || bytes.length !== 16 + ne * 5 + n * SAMPLE_BYTES) return null;
    let o = 16;
    const events: TapeEvent[] = [];
    for (let i = 0; i < ne; i++) {
      const k = TAPE_EVENTS[dv.getUint8(o + 4)];
      if (k) events.push({ t: dv.getUint32(o, true) / 1000, k });
      o += 5;
    }
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) { pos[i] = dv.getFloat32(o, true); o += 4; }
    if (!pos.every(Number.isFinite)) return null;
    const rot = new Int16Array(n * 4);
    for (let i = 0; i < n * 4; i++) { rot[i] = dv.getInt16(o, true); o += 2; }
    const spd = new Uint16Array(n);
    for (let i = 0; i < n; i++) { spd[i] = dv.getUint16(o, true); o += 2; }
    const thr = bytes.slice(o, o + n); o += n;
    const flg = bytes.slice(o, o + n);
    return { hz, pos, rot, spd, thr, flg, events };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- browser storage

/** What the list of saved replays shows, kept apart from the (much larger) samples. */
export interface ReplayMeta {
  id: string;
  /** When it was flown (ms since epoch). */
  at: number;
  mode: string;
  /** Course, start location or battle name, for the list. */
  label: string;
  aircraft: string;
  paint?: string;
  theme?: string;
  /** Seconds. */
  duration: number;
  /** Stored characters. */
  size: number;
}

const INDEX = "himaljet:replays";
const ITEM = "himaljet:replay:";
/** Characters kept for all saved replays together (about 3 MB of localStorage, with the UTF-16 cost). */
export const REPLAY_BUDGET = 1_500_000;
export const MAX_REPLAYS = 12;

function readIndex(): ReplayMeta[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(INDEX) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((m): m is ReplayMeta => !!m && typeof m === "object" && typeof m.id === "string" && /^[a-z0-9]{1,24}$/.test(m.id)
      && typeof m.at === "number" && typeof m.size === "number" && typeof m.duration === "number"
      && typeof m.mode === "string" && typeof m.label === "string" && typeof m.aircraft === "string");
  } catch {
    return [];
  }
}

/** Saved replays, newest first. */
export function listReplays(): ReplayMeta[] {
  return readIndex().sort((a, b) => b.at - a.at);
}

export function loadReplay(id: string): Tape | null {
  try {
    return decodeTape(localStorage.getItem(ITEM + id));
  } catch {
    return null;
  }
}

/** Which saved replays must go so `incoming` more characters fit: oldest first. Pure, for tests. */
export function replaysToDrop(list: ReplayMeta[], incoming: number, budget = REPLAY_BUDGET, max = MAX_REPLAYS): string[] {
  const keep = [...list].sort((a, b) => b.at - a.at);
  const drop: string[] = [];
  let used = keep.reduce((s, m) => s + m.size, 0);
  while (keep.length > 0 && (used + incoming > budget || keep.length + 1 > max)) {
    const m = keep.pop()!;
    used -= m.size;
    drop.push(m.id);
  }
  return drop;
}

export type SaveResult = { ok: true; meta: ReplayMeta; dropped: number } | { ok: false; reason: "too-big" | "storage" };

/** Saves a replay, dropping the oldest saved ones if it would not fit the budget. */
export function saveReplay(tape: Tape, info: Omit<ReplayMeta, "id" | "duration" | "size">): SaveResult {
  const text = encodeTape(tape);
  if (text.length > REPLAY_BUDGET) return { ok: false, reason: "too-big" };
  const list = readIndex();
  const drop = replaysToDrop(list, text.length);
  const id = (Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36)).slice(0, 24);
  const meta: ReplayMeta = { ...info, id, duration: Math.round(tapeDuration(tape) * 10) / 10, size: text.length };
  try {
    for (const d of drop) localStorage.removeItem(ITEM + d);
    const rest = list.filter((m) => !drop.includes(m.id));
    // the samples first: samples without an index entry are harmless, an entry without samples is skipped
    localStorage.setItem(ITEM + id, text);
    localStorage.setItem(INDEX, JSON.stringify([...rest, meta]));
    return { ok: true, meta, dropped: drop.length };
  } catch {
    try { localStorage.removeItem(ITEM + id); } catch { /* ignore */ }
    // the dropped entries are gone either way: keep the index honest
    try { localStorage.setItem(INDEX, JSON.stringify(list.filter((m) => !drop.includes(m.id)))); } catch { /* ignore */ }
    return { ok: false, reason: "storage" };
  }
}

export function deleteReplay(id: string): void {
  try {
    localStorage.removeItem(ITEM + id);
    localStorage.setItem(INDEX, JSON.stringify(readIndex().filter((m) => m.id !== id)));
  } catch { /* ignore */ }
}

/** Characters used by saved replays. */
export function replayUsage(): number {
  return readIndex().reduce((s, m) => s + m.size, 0);
}
