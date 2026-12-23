// Small vector/quaternion helpers for server-side flight (AI bandits, missiles) and hit tests.
// Plain numbers, no Three, so the game server stays light and this stays unit-testable.

export interface V3 { x: number; y: number; z: number }
export type Quat = [number, number, number, number]; // x y z w

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
export const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
export function norm(a: V3): V3 {
  const l = len(a) || 1;
  a.x /= l; a.y /= l; a.z /= l;
  return a;
}

/** Nose direction of a body with orientation q (Three's convention: forward is -Z). */
export function forwardOf(q: ArrayLike<number>, out: V3 = v3()): V3 {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  out.x = -2 * (x * z + w * y);
  out.y = -2 * (y * z - w * x);
  out.z = -(1 - 2 * (x * x + y * y));
  return out;
}

/** Orientation for a body flying along unit vector `f`, banked by `bank` rad (+ = right wing down). */
export function quatFromDir(f: V3, bank: number): Quat {
  // right = f × up, up0 = right × f
  const ry = 0;
  let rx = -f.z, rz = f.x;
  let rl = Math.hypot(rx, rz);
  if (rl < 1e-6) { rx = 1; rz = 0; rl = 1; }
  rx /= rl; rz /= rl;
  const ux0 = ry * f.z - rz * f.y, uy0 = rz * f.x - rx * f.z, uz0 = rx * f.y - ry * f.x;
  const c = Math.cos(bank), s = Math.sin(bank);
  const Rx = rx * c - ux0 * s, Ry = ry * c - uy0 * s, Rz = rz * c - uz0 * s;
  const Ux = ux0 * c + rx * s, Uy = uy0 * c + ry * s, Uz = uz0 * c + rz * s;
  const Bx = -f.x, By = -f.y, Bz = -f.z;
  // rotation matrix with columns R, U, B → quaternion
  const m00 = Rx, m01 = Ux, m02 = Bx, m10 = Ry, m11 = Uy, m12 = By, m20 = Rz, m21 = Uz, m22 = Bz;
  const tr = m00 + m11 + m22;
  let qx: number, qy: number, qz: number, qw: number;
  if (tr > 0) {
    const S = Math.sqrt(tr + 1) * 2;
    qw = 0.25 * S; qx = (m21 - m12) / S; qy = (m02 - m20) / S; qz = (m10 - m01) / S;
  } else if (m00 > m11 && m00 > m22) {
    const S = Math.sqrt(1 + m00 - m11 - m22) * 2;
    qw = (m21 - m12) / S; qx = 0.25 * S; qy = (m01 + m10) / S; qz = (m02 + m20) / S;
  } else if (m11 > m22) {
    const S = Math.sqrt(1 + m11 - m00 - m22) * 2;
    qw = (m02 - m20) / S; qx = (m01 + m10) / S; qy = 0.25 * S; qz = (m12 + m21) / S;
  } else {
    const S = Math.sqrt(1 + m22 - m00 - m11) * 2;
    qw = (m10 - m01) / S; qx = (m02 + m20) / S; qy = (m12 + m21) / S; qz = 0.25 * S;
  }
  return [qx, qy, qz, qw];
}

/**
 * Turns unit vector `dir` toward unit vector `want` by at most `maxAngle` rad (in place).
 * Returns the angle that was left before turning.
 */
export function turnToward(dir: V3, want: V3, maxAngle: number): number {
  const c = Math.max(-1, Math.min(1, dot(dir, want)));
  const ang = Math.acos(c);
  if (ang < 1e-6) return 0;
  if (ang <= maxAngle) {
    dir.x = want.x; dir.y = want.y; dir.z = want.z;
    return ang;
  }
  // slerp by maxAngle/ang
  const t = maxAngle / ang, so = Math.sin(ang);
  const a = Math.sin((1 - t) * ang) / so, b = Math.sin(t * ang) / so;
  dir.x = dir.x * a + want.x * b;
  dir.y = dir.y * a + want.y * b;
  dir.z = dir.z * a + want.z * b;
  norm(dir);
  return ang;
}

/** Closest distance from the origin to the segment p→q (relative coordinates). */
export function segmentMinDist(px: number, py: number, pz: number, qx: number, qy: number, qz: number): number {
  const dx = qx - px, dy = qy - py, dz = qz - pz;
  const l2 = dx * dx + dy * dy + dz * dz;
  let t = l2 > 0 ? -(px * dx + py * dy + pz * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px + dx * t, py + dy * t, pz + dz * t);
}

/** Small seeded RNG (mulberry32) so tests can make the server's dice deterministic. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian sample (Box-Muller). */
export function gauss(r: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - r() * 0.999999)) * Math.cos(2 * Math.PI * r());
}
