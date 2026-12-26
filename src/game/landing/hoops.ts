import * as THREE from "three";

const MAX = 24;
const C_NEXT = new THREE.Color(1.6, 1.25, 0.25); // HDR: blooms
const C_LATER = new THREE.Color(0.45, 0.7, 1.05);
const C_DONE = new THREE.Color(0.16, 0.42, 0.22);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1), _n = new THREE.Vector3();

export interface Hoop { x: number; y: number; z: number; nx: number; nz: number }

/**
 * Approach hoops for the Landing Challenge: small rings along the path to fly, one instanced draw.
 * The next hoop is gold, later ones blue, passed ones dim green.
 */
export class ApproachHoops {
  readonly group = new THREE.Group();
  readonly radius: number;
  private geo = new THREE.TorusGeometry(1, 0.06, 8, 40);
  private mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.85, depthWrite: false });
  private rings = new THREE.InstancedMesh(this.geo, this.mat, MAX);
  private hoops: Hoop[] = [];
  private lastNext = -2;

  constructor(radius = 38) {
    this.radius = radius;
    this.rings.count = 0;
    this.rings.frustumCulled = false;
    this.rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.group.add(this.rings);
    this.group.visible = false;
  }

  set(hoops: Hoop[] | null): void {
    this.hoops = hoops ? hoops.slice(0, MAX) : [];
    this.lastNext = -2;
    this.group.visible = this.hoops.length > 0;
    this.rings.count = this.hoops.length;
    this.hoops.forEach((h, i) => {
      _q.setFromUnitVectors(_z, _n.set(h.nx, 0, h.nz).normalize());
      _m.compose(_p.set(h.x, h.y, h.z), _q, _s.setScalar(this.radius));
      this.rings.setMatrixAt(i, _m);
    });
    this.rings.instanceMatrix.needsUpdate = true;
  }

  get count(): number {
    return this.hoops.length;
  }

  at(i: number): Hoop | undefined {
    return this.hoops[i];
  }

  /** next: index of the next hoop to fly through (count when all are behind). */
  update(next: number, time: number): void {
    if (!this.group.visible) return;
    if (next !== this.lastNext) {
      this.lastNext = next;
      for (let i = 0; i < this.hoops.length; i++) this.rings.setColorAt(i, i < next ? C_DONE : i === next ? C_NEXT : C_LATER);
      this.rings.instanceColor!.needsUpdate = true;
    }
    this.mat.opacity = 0.8 + 0.12 * Math.sin(time * 5);
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
    this.rings.dispose();
    this.group.clear();
  }
}
