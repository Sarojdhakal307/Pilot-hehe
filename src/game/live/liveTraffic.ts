// Live aircraft as the fleet draws them: moved on from their last reported position, so they glide
// between updates instead of jumping.
import type { Projection } from "../geo/projection";
import type { TrafficPlane } from "../traffic/schedule";
import { DEG } from "../core/math";
import { MAX_LIVE, type LivePlane } from "./data";

/** An aircraft not heard of for this long (s) is no longer shown. */
const LOST = 75;
/** Time (s) over which a correction is blended in. */
const BLEND = 6;

interface Slot { plane: TrafficPlane; fix: (LivePlane & { x: number; z: number; vx: number; vz: number }) | null; ox: number; oy: number; oz: number; blendAt: number }

export class LiveTraffic {
  readonly planes: TrafficPlane[] = [];
  private slots: Slot[] = [];

  constructor(private proj: Projection) {
    for (let id = 0; id < MAX_LIVE; id++) {
      const plane: TrafficPlane = { id, kind: "airliner", x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0, speed: 0, ground: false, gone: true, label: "" };
      this.planes.push(plane);
      this.slots.push({ plane, fix: null, ox: 0, oy: 0, oz: 0, blendAt: -Infinity });
    }
  }

  /** New reports. now: the server's clock (ms), the one their times are in. */
  receive(list: LivePlane[], now: number): void {
    for (const r of list) {
      const s = this.slots.find((k) => k.fix?.id === r.id) ?? this.slots.find((k) => !k.fix);
      if (!s) break;
      if (s.fix?.id === r.id && s.fix.at >= r.at) continue;
      const known = s.fix?.id === r.id && !s.plane.gone;
      const at = this.proj.toWorld(r.lon, r.lat);
      s.fix = { ...r, x: at.x, z: at.z, vx: Math.sin(r.track * DEG) * r.speed, vz: -Math.cos(r.track * DEG) * r.speed };
      const { x, y, z } = s.plane;
      s.blendAt = -Infinity;
      this.place(s, now);
      // keep it where it was seen and slide it over to the corrected path
      const far = Math.hypot(x - s.plane.x, z - s.plane.z) > 6000;
      s.ox = known && !far ? x - s.plane.x : 0;
      s.oy = known && !far ? y - s.plane.y : 0;
      s.oz = known && !far ? z - s.plane.z : 0;
      s.blendAt = now;
      this.place(s, now);
    }
  }

  clear(): void {
    for (const s of this.slots) { s.fix = null; s.plane.gone = true; }
  }

  update(now: number): void {
    for (const s of this.slots) if (s.fix) this.place(s, now);
  }

  private place(s: Slot, now: number): void {
    const f = s.fix!, p = s.plane, dt = Math.max(0, (now - f.at) / 1000);
    if (dt > LOST) { s.fix = null; p.gone = true; return; }
    const u = Math.min(1, Math.max(0, (now - s.blendAt) / 1000 / BLEND)), k = 1 - u * u * (3 - 2 * u);
    p.x = f.x + f.vx * dt + s.ox * k;
    p.z = f.z + f.vz * dt + s.oz * k;
    p.ground = f.alt === null;
    // a climb or descent is only carried on for a while: nobody reports the levelling off
    p.y = (f.alt ?? 0) + f.climb * Math.min(dt, 20) + s.oy * k;
    p.heading = f.track * DEG;
    p.pitch = f.speed > 20 ? Math.atan2(f.climb, f.speed) * 0.8 : 0;
    p.speed = f.speed;
    p.kind = f.kind;
    p.label = f.label;
    p.gone = false;
  }
}
