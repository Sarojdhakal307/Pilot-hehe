import * as THREE from "three";
import type { HeightField } from "./heightfield";
import type { WorkerRequest, WorkerResponse, Vec3Tuple } from "./protocol";

export const CHUNK_SIZE = 2400;

export interface TerrainQuality {
  /** Chunk rings around the centre chunk. */
  radius: number;
  /** Segments per chunk side for ring distance 0..n (last value repeats). */
  ringRes: number[];
  /** Far mesh grid spacing in metres. */
  farStep: number;
  /** Trees per near chunk (0 disables). */
  trees: number;
}

interface Chunk {
  key: number;
  cx: number;
  cz: number;
  ring: number;
  res: number; // resolution of the mesh currently shown (0 = none)
  wantRes: number;
  pendingId: number; // in-flight request id (0 = none)
  pendingSun: number; // sun version the in-flight request was baked with
  sunVersion: number;
  mesh: THREE.Mesh | null;
  trees: Float32Array | null;
}

const key = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

/** A tiny pool of terrain workers with in-flight accounting. */
class WorkerPool {
  private workers: Worker[] = [];
  private busy: number[] = [];
  constructor(count: number, onMessage: (m: WorkerResponse, worker: number) => void) {
    for (let i = 0; i < count; i++) {
      const w = new Worker(new URL("./terrain.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<WorkerResponse>) => {
        this.busy[i]--;
        onMessage(e.data, i);
      };
      this.workers.push(w);
      this.busy.push(0);
    }
  }
  broadcast(msg: WorkerRequest) {
    for (const w of this.workers) w.postMessage(msg);
  }
  /** Sends to the least busy worker if it has capacity. */
  trySend(msg: WorkerRequest, maxPerWorker: number): boolean {
    let best = 0;
    for (let i = 1; i < this.workers.length; i++) if (this.busy[i] < this.busy[best]) best = i;
    if (this.busy[best] >= maxPerWorker) return false;
    this.busy[best]++;
    this.workers[best].postMessage(msg);
    return true;
  }
  get idle(): boolean {
    return this.busy.every((b) => b === 0);
  }
  dispose() {
    for (const w of this.workers) w.terminate();
    this.workers = [];
  }
}

/**
 * Streams terrain chunks in rings around the camera. Nearer rings get denser meshes. A low-res
 * mesh of the whole map fills everything outside the fully-loaded square, discarding its own
 * fragments inside it, so there are never holes while chunks stream.
 */
export class TerrainSystem {
  readonly group = new THREE.Group();
  private chunks = new Map<number, Chunk>();
  private byRequest = new Map<number, Chunk>();
  private indexCache = new Map<number, THREE.BufferAttribute>();
  private pool: WorkerPool;
  private nextId = 1;
  private centerX = Number.NaN;
  private centerZ = Number.NaN;
  private queue: Chunk[] = [];
  private queueDirty = true;
  private far: THREE.Mesh | null = null;
  private farRequest = 0;
  private sun: Vec3Tuple = [0, 1, 0];
  private sunVersion = 0;
  private treesVersion = 0;
  private quality: TerrainQuality;
  /** Fires once the first rings and the far mesh exist. */
  onInitialReady: (() => void) | null = null;
  private initialFired = false;
  /** Fraction of the initial working set that is built (for the loading bar). */
  initialProgress = 0;

  /** The terrain materials (for compiling their programs before the first chunk arrives). */
  get materials(): THREE.Material[] {
    return [this.nearMat, this.farMat];
  }

  constructor(
    hf: HeightField,
    private nearMat: THREE.ShaderMaterial,
    private farMat: THREE.ShaderMaterial,
    quality: TerrainQuality,
    cities: Float32Array,
  ) {
    this.quality = quality;
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
    this.pool = new WorkerPool(Math.max(1, Math.min(3, cores - 2)), (m) => this.onMessage(m));
    // Each worker gets its own copy of the grid (structured clone, not transferred).
    this.pool.broadcast({ type: "init", header: hf.header, heights: hf.heights, water: hf.water, zones: hf.zones, cities });
    this.group.name = "terrain";
  }

  setQuality(q: TerrainQuality): void {
    const farChanged = q.farStep !== this.quality.farStep;
    const treesChanged = q.trees !== this.quality.trees;
    this.quality = q;
    if (farChanged) this.requestFar();
    if (treesChanged) for (const c of this.chunks.values()) if (c.ring <= 1) c.sunVersion = -1; // forces a rebuild with trees
    this.recenter(this.centerX, this.centerZ, true);
  }

  setSun(dir: THREE.Vector3): void {
    this.sun = [dir.x, dir.y, dir.z];
    this.sunVersion++;
    this.queueDirty = true;
    this.requestFar();
  }

  /** Increments whenever the set of near-chunk trees changes. */
  get treeVersion(): number {
    return this.treesVersion;
  }

  forEachTrees(fn: (t: Float32Array) => void): void {
    for (const c of this.chunks.values()) if (c.trees && c.mesh && c.ring <= 1) fn(c.trees);
  }

  private resFor(ring: number): number {
    const r = this.quality.ringRes;
    return r[Math.min(ring, r.length - 1)];
  }

  private requestFar(): void {
    this.farRequest = this.nextId++;
    // sent from update() when a worker is free; the far mesh is high priority
  }

  update(camX: number, camZ: number): void {
    const cx = Math.floor(camX / CHUNK_SIZE), cz = Math.floor(camZ / CHUNK_SIZE);
    if (Number.isNaN(this.centerX)) this.recenter(cx, cz, true);
    else {
      // hysteresis: only move the centre once we are 15% into a neighbouring chunk
      const fx = camX / CHUNK_SIZE - (this.centerX + 0.5), fz = camZ / CHUNK_SIZE - (this.centerZ + 0.5);
      if (Math.abs(fx) > 0.65 || Math.abs(fz) > 0.65) this.recenter(cx, cz, false);
    }
    this.dispatch();
    this.updateCoverage();
  }

  private recenter(cx: number, cz: number, force: boolean): void {
    if (Number.isNaN(cx)) return;
    if (!force && cx === this.centerX && cz === this.centerZ) return;
    this.centerX = cx;
    this.centerZ = cz;
    const R = this.quality.radius;
    for (const c of this.chunks.values()) {
      const ring = Math.max(Math.abs(c.cx - cx), Math.abs(c.cz - cz));
      if (ring > R) this.removeChunk(c);
    }
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const k = key(cx + dx, cz + dz);
        let c = this.chunks.get(k);
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        if (!c) {
          c = { key: k, cx: cx + dx, cz: cz + dz, ring, res: 0, wantRes: 0, pendingId: 0, pendingSun: 0, sunVersion: -1, mesh: null, trees: null };
          this.chunks.set(k, c);
        }
        c.ring = ring;
        c.wantRes = this.resFor(ring);
      }
    }
    this.queueDirty = true;
  }

  private removeChunk(c: Chunk): void {
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
      if (c.trees) this.treesVersion++;
    }
    if (c.pendingId) this.byRequest.delete(c.pendingId);
    this.chunks.delete(c.key);
  }

  private needsWork(c: Chunk): boolean {
    return !c.pendingId && (c.res !== c.wantRes || c.sunVersion !== this.sunVersion);
  }

  private dispatch(): void {
    if (this.farRequest && this.pool.trySend({ type: "far", id: this.farRequest, step: this.quality.farStep, pad: 40000, sun: this.sun }, 3)) {
      this.farRequest = 0;
    }
    if (this.queueDirty) {
      this.queue = [];
      for (const c of this.chunks.values()) if (this.needsWork(c)) this.queue.push(c);
      // missing meshes first, then nearest; sun re-bakes last
      this.queue.sort((a, b) => (a.mesh ? 1 : 0) - (b.mesh ? 1 : 0) || a.ring - b.ring || (a.res === a.wantRes ? 1 : 0) - (b.res === b.wantRes ? 1 : 0));
      this.queueDirty = false;
    }
    while (this.queue.length) {
      const c = this.queue[0];
      if (!this.chunks.has(c.key) || !this.needsWork(c)) { this.queue.shift(); continue; }
      const id = this.nextId++;
      const trees = c.ring <= 1 ? this.quality.trees : 0;
      const ok = this.pool.trySend({ type: "chunk", id, cx: c.cx, cz: c.cz, size: CHUNK_SIZE, res: c.wantRes, sun: this.sun, trees }, 3);
      if (!ok) break;
      this.queue.shift();
      c.pendingId = id;
      this.byRequest.set(id, c);
      c.pendingSun = this.sunVersion;
    }
  }

  private indexFor(res: number): THREE.BufferAttribute {
    let idx = this.indexCache.get(res);
    if (idx) return idx;
    const n = res + 1;
    const tris: number[] = [];
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
    // skirt strips: top row edge (j=0), bottom (j=res), left (i=0), right (i=res)
    const base = n * n;
    const strip = (start: number, edgeIndex: (k: number) => number, flip: boolean) => {
      for (let k = 0; k < res; k++) {
        const t0 = edgeIndex(k), t1 = edgeIndex(k + 1), s0 = start + k, s1 = start + k + 1;
        if (flip) tris.push(t0, t1, s0, t1, s1, s0);
        else tris.push(t0, s0, t1, t1, s0, s1);
      }
    };
    strip(base, (k) => k, false);
    strip(base + n, (k) => res * n + k, true);
    strip(base + 2 * n, (k) => k * n, true);
    strip(base + 3 * n, (k) => k * n + res, false);
    idx = new THREE.BufferAttribute(new Uint16Array(tris), 1);
    this.indexCache.set(res, idx);
    return idx;
  }

  private onMessage(m: WorkerResponse): void {
    if (m.type === "far") {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3, true));
      geo.setAttribute("shade", new THREE.BufferAttribute(m.shade, 2, true));
      const tris = new Uint32Array((m.cols - 1) * (m.rows - 1) * 6);
      let t = 0;
      for (let j = 0; j < m.rows - 1; j++) for (let i = 0; i < m.cols - 1; i++) {
        const a = j * m.cols + i, b = a + 1, c = a + m.cols, d = c + 1;
        tris[t++] = a; tris[t++] = c; tris[t++] = b; tris[t++] = b; tris[t++] = c; tris[t++] = d;
      }
      geo.setIndex(new THREE.BufferAttribute(tris, 1));
      if (this.far) { this.group.remove(this.far); this.far.geometry.dispose(); }
      this.far = new THREE.Mesh(geo, this.farMat);
      this.far.position.set(m.originX, 0, m.originZ);
      this.far.frustumCulled = false;
      this.far.renderOrder = 1; // after near chunks, so early-z rejects most of it
      this.far.matrixAutoUpdate = false;
      this.far.updateMatrix();
      this.group.add(this.far);
      this.checkInitial();
      return;
    }
    const c = this.byRequest.get(m.id);
    this.byRequest.delete(m.id);
    if (!c || c.pendingId !== m.id) return; // chunk was dropped meanwhile
    c.pendingId = 0;
    const n = this.resFromVertexCount(m.positions.length / 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3, true));
    geo.setAttribute("shade", new THREE.BufferAttribute(m.shade, 2, true));
    geo.setIndex(this.indexFor(n));
    const mid = CHUNK_SIZE / 2;
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, m.minY - 60, 0), new THREE.Vector3(CHUNK_SIZE, m.maxY + 5, CHUNK_SIZE));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(mid, (m.minY + m.maxY) / 2, mid), Math.hypot(mid, mid, (m.maxY - m.minY) / 2 + 60));
    if (c.mesh) {
      c.mesh.geometry.dispose();
      c.mesh.geometry = geo;
    } else {
      c.mesh = new THREE.Mesh(geo, this.nearMat);
      c.mesh.position.set(c.cx * CHUNK_SIZE, 0, c.cz * CHUNK_SIZE);
      c.mesh.matrixAutoUpdate = false;
      c.mesh.updateMatrix();
      this.group.add(c.mesh);
    }
    c.res = n;
    c.sunVersion = c.pendingSun;
    if (m.trees || c.trees) {
      c.trees = m.trees;
      this.treesVersion++;
    }
    this.queueDirty = true;
    this.checkInitial();
  }

  private resFromVertexCount(v: number): number {
    // v = (res+1)^2 + 4(res+1)  =>  (res+1) = -2 + sqrt(4 + v)
    return Math.round(-2 + Math.sqrt(4 + v)) - 1;
  }

  /** Largest ring k such that every chunk with ring <= k has a mesh; drives the far-mesh hole. */
  private updateCoverage(): void {
    const R = this.quality.radius;
    const ready = new Array<boolean>(R + 1).fill(true);
    for (const c of this.chunks.values()) if (!c.mesh && c.ring <= R) ready[c.ring] = false;
    let k = -1;
    while (k + 1 <= R && ready[k + 1]) k++;
    const rect = (this.farMat.uniforms.uNearRect.value as THREE.Vector4);
    if (k < 0) rect.set(1, 1, -1, -1);
    else rect.set((this.centerX - k) * CHUNK_SIZE, (this.centerZ - k) * CHUNK_SIZE, (this.centerX + k + 1) * CHUNK_SIZE, (this.centerZ + k + 1) * CHUNK_SIZE);
    for (const c of this.chunks.values()) if (c.mesh) c.mesh.visible = c.ring <= k;
    this.initialProgress = k < 0 ? 0 : (k + 1) / (R + 1);
  }

  private checkInitial(): void {
    if (this.initialFired || !this.far) return;
    let ok = true;
    for (const c of this.chunks.values()) if (c.ring <= 2 && !c.mesh) { ok = false; break; }
    if (ok) {
      this.initialFired = true;
      this.onInitialReady?.();
    }
  }

  /** Number of chunk meshes currently drawn (for the debug overlay). */
  get visibleChunks(): number {
    let n = 0;
    for (const c of this.chunks.values()) if (c.mesh?.visible) n++;
    return n;
  }

  dispose(): void {
    this.pool.dispose();
    for (const c of this.chunks.values()) c.mesh?.geometry.dispose();
    this.chunks.clear();
    if (this.far) this.far.geometry.dispose();
    this.indexCache.clear();
    this.group.clear();
  }
}
