// Ghost racing: your personal best run through a course, recorded as compact samples and replayed
// as a see-through jet. Ghosts live only in this browser (localStorage), never on the server.

/** Samples per second of race time. 10 Hz with interpolation looks smooth at race speeds. */
export const GHOST_HZ = 10;
const STEP_MS = 1000 / GHOST_HZ;
/** Longest run kept (a slow multi-lap run): 20 minutes. */
const MAX_SAMPLES = 20 * 60 * GHOST_HZ;
const FORMAT = 1;

export interface GhostData {
  course: string;
  laps: number;
  /** Finish time (ms) of the run. */
  timeMs: number;
  /** Race time (ms) at each gate, in order. */
  splits: number[];
  /** x, y, z per sample (metres), sample i at i * 100 ms after the start. */
  pos: Float32Array;
  /** Quaternion x, y, z, w per sample, scaled to ±32767. */
  rot: Int16Array;
}

export const ghostKey = (course: string, laps: number) => `${course}:${laps}`;

/** Records a run while it is flown. Call `sample` every frame; it keeps one sample per 100 ms. */
export class GhostRecorder {
  private pos: number[] = [];
  private rot: number[] = [];
  private next = 0;
  /** The previous frame, so each 100 ms slot is interpolated between the frames either side. */
  private last: number[] | null = null;

  get samples(): number {
    return this.pos.length / 3;
  }

  sample(tMs: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number): void {
    if (tMs < 0 || this.samples >= MAX_SAMPLES) return;
    const cur = [tMs, x, y, z, qx, qy, qz, qw];
    const a0 = this.last && this.last[0] < tMs ? this.last : cur;
    // fill every 100 ms slot up to now, interpolated between the previous frame and this one
    while (this.next <= tMs && this.samples < MAX_SAMPLES) {
      const f = a0 === cur ? 1 : Math.max(0, Math.min(1, (this.next - a0[0]) / (tMs - a0[0])));
      const l = (i: number) => a0[i] + (cur[i] - a0[i]) * f;
      const s = a0[4] * qx + a0[5] * qy + a0[6] * qz + a0[7] * qw < 0 ? -1 : 1;
      const rq = [4, 5, 6, 7].map((i) => a0[i] * s + (cur[i] - a0[i] * s) * f);
      const n = Math.hypot(rq[0], rq[1], rq[2], rq[3]) || 1;
      this.pos.push(l(1), l(2), l(3));
      this.rot.push(q16(rq[0] / n), q16(rq[1] / n), q16(rq[2] / n), q16(rq[3] / n));
      this.next += STEP_MS;
    }
    this.last = cur;
  }

  finish(course: string, laps: number, timeMs: number, splits: number[]): GhostData | null {
    if (this.samples < 2) return null;
    return { course, laps, timeMs: Math.round(timeMs), splits: splits.map((s) => Math.round(s)), pos: Float32Array.from(this.pos), rot: Int16Array.from(this.rot) };
  }
}

const q16 = (v: number) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));

export interface GhostPose {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
}

/** The ghost's pose at a race time (ms): position lerped, rotation nlerped. False past its end. */
export function ghostPose(g: GhostData, tMs: number, out: GhostPose): boolean {
  const n = g.pos.length / 3;
  if (n < 2 || tMs < 0) return false;
  const f = tMs / STEP_MS;
  const i = Math.floor(f);
  if (i >= n - 1) return false;
  const a = f - i, p = g.pos, r = g.rot;
  out.x = p[i * 3] + (p[i * 3 + 3] - p[i * 3]) * a;
  out.y = p[i * 3 + 1] + (p[i * 3 + 4] - p[i * 3 + 1]) * a;
  out.z = p[i * 3 + 2] + (p[i * 3 + 5] - p[i * 3 + 2]) * a;
  let x0 = r[i * 4], y0 = r[i * 4 + 1], z0 = r[i * 4 + 2], w0 = r[i * 4 + 3];
  const x1 = r[i * 4 + 4], y1 = r[i * 4 + 5], z1 = r[i * 4 + 6], w1 = r[i * 4 + 7];
  // take the short way round
  if (x0 * x1 + y0 * y1 + z0 * z1 + w0 * w1 < 0) { x0 = -x0; y0 = -y0; z0 = -z0; w0 = -w0; }
  const qx = x0 + (x1 - x0) * a, qy = y0 + (y1 - y0) * a, qz = z0 + (z1 - z0) * a, qw = w0 + (w1 - w0) * a;
  const len = Math.hypot(qx, qy, qz, qw) || 1;
  out.qx = qx / len; out.qy = qy / len; out.qz = qz / len; out.qw = qw / len;
  return true;
}

/** Time ahead (negative) or behind (positive) the ghost at gate k (1-based), if the ghost has it. */
export function splitDelta(g: GhostData | null, k: number, splitMs: number): number | null {
  if (!g || k < 1 || k > g.splits.length) return null;
  return Math.round(splitMs - g.splits[k - 1]);
}

// ---------------------------------------------------------------- encoding (base64 of a small binary)

export function encodeGhost(g: GhostData): string {
  const n = g.pos.length / 3, ns = g.splits.length;
  const head = 4 * 4; // format, timeMs, samples, splits
  const buf = new ArrayBuffer(head + ns * 4 + n * 12 + n * 8);
  const dv = new DataView(buf);
  dv.setUint32(0, FORMAT, true);
  dv.setUint32(4, g.timeMs, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, ns, true);
  let o = head;
  for (const s of g.splits) { dv.setUint32(o, Math.max(0, s), true); o += 4; }
  for (let i = 0; i < n * 3; i++) { dv.setFloat32(o, g.pos[i], true); o += 4; }
  for (let i = 0; i < n * 4; i++) { dv.setInt16(o, g.rot[i], true); o += 2; }
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Decodes a stored ghost; null for anything damaged or of an unknown format. */
export function decodeGhost(course: string, laps: number, text: unknown): GhostData | null {
  if (typeof text !== "string" || text.length < 24 || text.length > 2_000_000) return null;
  try {
    const bin = atob(text);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dv = new DataView(bytes.buffer);
    if (dv.getUint32(0, true) !== FORMAT) return null;
    const timeMs = dv.getUint32(4, true), n = dv.getUint32(8, true), ns = dv.getUint32(12, true);
    if (n < 2 || n > MAX_SAMPLES || ns > 1000 || bytes.length !== 16 + ns * 4 + n * 20) return null;
    let o = 16;
    const splits: number[] = [];
    for (let i = 0; i < ns; i++) { splits.push(dv.getUint32(o, true)); o += 4; }
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n * 3; i++) { pos[i] = dv.getFloat32(o, true); o += 4; }
    const rot = new Int16Array(n * 4);
    for (let i = 0; i < n * 4; i++) { rot[i] = dv.getInt16(o, true); o += 2; }
    if (!pos.every(Number.isFinite)) return null;
    return { course, laps, timeMs, splits, pos, rot };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- browser storage

const KEY = "himaljet:ghosts";
/** Characters kept for all ghosts together (about 1.2 MB of localStorage). */
export const GHOST_BUDGET = 600_000;

type Stored = Record<string, { at: number; g: string }>;

function readAll(): Stored {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Stored) : {};
  } catch {
    return {};
  }
}

export function loadGhost(course: string, laps: number): GhostData | null {
  const e = readAll()[ghostKey(course, laps)];
  return e ? decodeGhost(course, laps, e.g) : null;
}

/** Keeps the newest ghosts within the budget, dropping the oldest first. Pure, for tests. */
export function pruneGhosts(all: Stored, keep: string, budget = GHOST_BUDGET): Stored {
  const out: Stored = { ...all };
  const size = () => Object.values(out).reduce((s, e) => s + e.g.length, 0);
  const oldest = () => Object.entries(out).filter(([k]) => k !== keep).sort((a, b) => a[1].at - b[1].at)[0]?.[0];
  while (size() > budget) {
    const k = oldest();
    if (!k) break;
    delete out[k];
  }
  return out;
}

/** Saves a ghost if it beats the stored one (or there is none). Returns whether it was saved. */
export function saveGhostIfBest(g: GhostData, now = Date.now()): boolean {
  const k = ghostKey(g.course, g.laps);
  const all = readAll();
  const cur = all[k] ? decodeGhost(g.course, g.laps, all[k].g) : null;
  if (cur && cur.timeMs <= g.timeMs) return false;
  const text = encodeGhost(g);
  if (text.length > GHOST_BUDGET) return false;
  const next = pruneGhosts({ ...all, [k]: { at: now, g: text } }, k);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
    return true;
  } catch {
    return false; // storage full or unavailable: racing still works, just without a ghost
  }
}

export function clearGhosts(): void {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
