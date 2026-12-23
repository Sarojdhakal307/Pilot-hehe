// Snapshot interpolation for remote jets. Pure math, no Three, unit-tested.
// Remote states arrive ~20 times a second with network jitter; we render each remote jet a little in
// the past (INTERP_DELAY) and blend between the two samples that bracket that moment. If packets stop,
// we extrapolate briefly along the last velocity, then hold.
import type { StateTuple } from "./protocol";

export const INTERP_DELAY_MS = 110;
const MAX_EXTRAPOLATE_MS = 250;
const CAPACITY = 32;

export interface Sample {
  t: number; // server ms
  d: StateTuple;
}

export interface Pose {
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  speed: number; throttle: number; flags: number;
}

export class SnapshotBuffer {
  private buf: Sample[] = [];

  push(t: number, d: StateTuple): void {
    const b = this.buf;
    if (b.length && t <= b[b.length - 1].t) {
      // duplicate or out of order: keep the newest ordering only
      if (t === b[b.length - 1].t) b[b.length - 1] = { t, d };
      return;
    }
    b.push({ t, d });
    if (b.length > CAPACITY) b.shift();
  }

  get size(): number {
    return this.buf.length;
  }

  get latest(): Sample | undefined {
    return this.buf[this.buf.length - 1];
  }

  clear(): void {
    this.buf.length = 0;
  }

  /** Velocity (m/s) around server time `t`, from the two samples that bracket it (or the newest two). */
  velocity(t: number, out: { x: number; y: number; z: number }): boolean {
    const b = this.buf;
    if (b.length < 2) { out.x = out.y = out.z = 0; return false; }
    let i = b.length - 1;
    while (i > 1 && b[i - 1].t > t) i--;
    const a = b[i - 1], c = b[i];
    // a teleport (respawn) is not motion
    if (c.d[9] & 16) { out.x = out.y = out.z = 0; return false; }
    const dt = Math.max(1, c.t - a.t) / 1000;
    out.x = (c.d[0] - a.d[0]) / dt;
    out.y = (c.d[1] - a.d[1]) / dt;
    out.z = (c.d[2] - a.d[2]) / dt;
    return true;
  }

  /** Pose at server time `t` (normally serverNow - INTERP_DELAY_MS). Returns false when empty. */
  sample(t: number, out: Pose): boolean {
    const b = this.buf;
    if (!b.length) return false;
    if (t <= b[0].t || b.length === 1) {
      write(out, b[0].d);
      return true;
    }
    for (let i = b.length - 1; i > 0; i--) {
      const a = b[i - 1], c = b[i];
      if (t >= a.t && t <= c.t) {
        const f = (t - a.t) / Math.max(1, c.t - a.t);
        // a respawn is a teleport: never blend across it
        if (c.d[9] & 16) write(out, f < 0.5 ? a.d : c.d);
        else blend(out, a.d, c.d, f);
        return true;
      }
    }
    // newer than everything we have: extrapolate a little from the last two samples
    const a = b[b.length - 2], c = b[b.length - 1];
    const ahead = Math.min(t - c.t, MAX_EXTRAPOLATE_MS);
    const span = Math.max(1, c.t - a.t);
    blend(out, c.d, c.d, 0);
    if (!(c.d[9] & 4) && span < 400) {
      const k = ahead / span;
      out.x += (c.d[0] - a.d[0]) * k;
      out.y += (c.d[1] - a.d[1]) * k;
      out.z += (c.d[2] - a.d[2]) * k;
    }
    return true;
  }
}

function write(o: Pose, d: StateTuple): void {
  o.x = d[0]; o.y = d[1]; o.z = d[2];
  o.qx = d[3]; o.qy = d[4]; o.qz = d[5]; o.qw = d[6];
  o.speed = d[7]; o.throttle = d[8]; o.flags = d[9];
}

function blend(o: Pose, a: StateTuple, c: StateTuple, f: number): void {
  o.x = a[0] + (c[0] - a[0]) * f;
  o.y = a[1] + (c[1] - a[1]) * f;
  o.z = a[2] + (c[2] - a[2]) * f;
  // normalised lerp along the shortest arc (cheap and good enough for 50 ms steps)
  let bx = c[3], by = c[4], bz = c[5], bw = c[6];
  if (a[3] * bx + a[4] * by + a[5] * bz + a[6] * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let qx = a[3] + (bx - a[3]) * f, qy = a[4] + (by - a[4]) * f, qz = a[5] + (bz - a[5]) * f, qw = a[6] + (bw - a[6]) * f;
  const l = Math.hypot(qx, qy, qz, qw) || 1;
  qx /= l; qy /= l; qz /= l; qw /= l;
  o.qx = qx; o.qy = qy; o.qz = qz; o.qw = qw;
  o.speed = a[7] + (c[7] - a[7]) * f;
  o.throttle = a[8] + (c[8] - a[8]) * f;
  o.flags = f < 0.5 ? a[9] : c[9];
}

/**
 * Server clock estimate from ping/pong pairs. Keeps the lowest-RTT samples, which have the least
 * queueing delay and so the most accurate offset.
 */
export class ClockSync {
  private samples: Array<{ rtt: number; offset: number }> = [];
  offset = 0;
  rtt = 0;
  synced = false;

  /** c: local send time, s: server time in the reply, now: local receive time (all ms). */
  add(c: number, s: number, now: number): void {
    const rtt = Math.max(0, now - c);
    this.samples.push({ rtt, offset: s - (c + rtt / 2) });
    if (this.samples.length > 10) this.samples.shift();
    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
    this.offset = best.reduce((n, x) => n + x.offset, 0) / best.length;
    this.rtt = this.samples.reduce((n, x) => n + x.rtt, 0) / this.samples.length;
    this.synced = true;
  }

  serverNow(localNow: number): number {
    return localNow + this.offset;
  }
}
