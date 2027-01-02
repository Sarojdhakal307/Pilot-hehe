import * as THREE from "three";
import type { Projection } from "../geo/projection";
import type { Landscape } from "../terrain/surface";
import type { TerrainView } from "../terrain/view";
import type { TerrainQuality } from "../terrain/chunks";
import type { Vec3Tuple } from "../terrain/protocol";
import { gridIndex } from "../terrain/grid";
import {
  CELLS, MAP_FORMAT, hasFile, sampleTile, tileDistance, tileFrame, tileKey, tileSize, type TileFrame, type WorldManifest,
} from "./tiles";
import type { RunwayWorld } from "../world/world";
import type { LoadedTile, PlacedTile, TileRequest, TileResponse } from "./protocol";
import type { BuildingLook } from "./buildings";
import type { TreeBlock, TreeLook } from "./trees";
import DENSE from "../world/houses.json";

/** Files downloading at once. */
const MAX_LOADS = 8;
/** Meshes queued per worker. */
const MAX_BUILDS = 3;
/** Seconds of flight to load ahead of the aircraft. */
const LOOK_AHEAD = 12;
/** Tiles get their trees this far outside the range where they show (m), and keep them as far again. */
const PLANT_AHEAD = 500;
/** Tiles being planted at once. */
const MAX_PLANTING = 2;
/** Tiles with more buildings than the map files hold, and where the others are (see scripts/build-houses.mjs). */
const HOUSES = { url: "/terrain/houses-v1", tiles: new Set<string>(DENSE) };
/** Those others are drawn this far (share of the buildings' range). */
const REST_RANGE = 0.6;
/** Start anyway after this long (ms): coarse terrain is always there, and the rest keeps streaming. */
const START_TIMEOUT = 15000;

interface Tile {
  key: number; z: number; x: number; y: number;
  heights: Float32Array;
  /** Land cover, river and road picture, buildings (as loaded; see LoadedTile). */
  land: LoadedTile;
  /** The picture on the GPU, only while the tile is drawn. */
  mask: THREE.DataTexture | null;
  town: THREE.DataTexture | null;
  houses: THREE.Mesh | null;
  mesh: THREE.Mesh | null;
  /** In-flight build request (0 = none), and the sun the mesh is lit for. */
  building: number;
  sun: number;
  /** Its trees once planted (empty: none), and the request under way (0 = none). */
  trees: TreeBlock[] | null;
  planting: number;
  drawn: number;
}

/** The four children of a tile: loaded, drawn and dropped together. */
interface Family {
  key: number; z: number; x: number; y: number;
  state: "new" | "loading" | "ready";
  loadId: number;
  worker: number;
  tiles: Tile[];
  /** Last pass that wanted it, its distance then, and when a failed download may be retried. */
  wanted: number;
  dist: number;
  failures: number;
  retryAt: number;
}

export interface StreamedLook {
  material: THREE.ShaderMaterial;
  uSplit: { value: number };
  uAlt: { value: number };
  uMask: { value: THREE.Texture };
  uTown: { value: THREE.Texture };
  /** 1 when every building nearby is drawn as a box, 0 when some are only painted on the ground. */
  uBoxes: { value: number };
  uAirport: { value: THREE.Texture };
  uAirportRect: { value: THREE.Vector4 };
  buildings: BuildingLook;
  trees: TreeLook;
}

/**
 * The true-scale world: a quadtree of terrain tiles streamed around the camera. A tile is drawn until
 * all four of its children are ready, so there are never holes, only coarser ground. Collision reads
 * the finest loaded tile, on the same triangles that are drawn up close.
 */
export class StreamedWorld implements Landscape, TerrainView {
  readonly group = new THREE.Group();
  readonly sloped = true;
  readonly frame: TileFrame;
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  onInitialReady: (() => void) | null = null;
  initialProgress = 0;
  /** Trees are drawn here, not by the engine as in the classic world. */
  readonly treeVersion = 0;
  /** Diagnostics: bytes downloaded, files, failures, and checks made below full detail (see finestAt). */
  readonly stats = { bytes: 0, files: 0, failed: 0, evicted: 0 };

  private families = new Map<number, Family>();
  private tiles = new Map<number, Tile>();
  private byLoad = new Map<number, Family>();
  private byBuild = new Map<number, Tile>();
  private byPlant = new Map<number, Tile>();
  private workers: Worker[] = [];
  private loadsOn: number[] = [];
  private buildsOn: number[] = [];
  private buildWorker = new Map<number, number>();
  private nextId = 1;
  private pass = 0;
  private lastPass = -Infinity;
  private dirty = true;
  private blank: THREE.Texture = new THREE.Texture();
  private look: StreamedLook | null = null;
  private quality: TerrainQuality | null = null;
  private sun: Vec3Tuple = [0, 1, 0];
  private sunVersion = 1;
  private cam = { x: 0, z: 0, y: 0, vx: 0, vz: 0 };
  private next: { x: number; z: number } | null = null;
  private startedAt = 0;
  private started = false;
  private mostPending = 1;
  private disposed = false;
  private readonly grid = new THREE.BufferAttribute(tileGrid(), 3);
  private readonly index = new THREE.BufferAttribute(gridIndex(CELLS), 1);

  /** base: where the tile folders are, e.g. /world/r6-1. */
  constructor(readonly manifest: WorldManifest, private readonly base: string, readonly projection: Projection) {
    if (manifest.cells !== CELLS || manifest.format !== MAP_FORMAT) throw new Error("This map was made for another version of the game. Reload the page.");
    this.frame = tileFrame(projection);
    const { z, y, rows } = manifest.detail, s = tileSize(this.frame, z);
    this.minX = this.frame.x0 + Math.min(...rows.map((r) => r[0])) * s;
    this.maxX = this.frame.x0 + (Math.max(...rows.map((r) => r[1])) + 1) * s;
    this.minZ = this.frame.z0 + y * s;
    this.maxZ = this.minZ + rows.length * s;
    this.group.name = "terrain";
  }

  static async open(manifestUrl: string, projection: Projection, signal?: AbortSignal): Promise<StreamedWorld> {
    const res = await fetch(manifestUrl, { signal });
    if (!res.ok) throw new Error(`The Real Nepal map isn't available on this server (${res.status})`);
    return new StreamedWorld(await res.json() as WorldManifest, manifestUrl.slice(0, manifestUrl.lastIndexOf("/")), projection);
  }

  /** Starts the workers and loads the coarsest terrain of the whole map. */
  async start(look: StreamedLook, quality: TerrainQuality, runways: RunwayWorld[], onProgress: (f: number) => void): Promise<void> {
    this.look = look;
    this.blank = look.uMask.value;
    this.setQuality(quality);
    const cores = navigator.hardwareConcurrency || 4;
    for (let i = 0; i < Math.max(1, Math.min(3, cores - 2)); i++) {
      const w = new Worker(new URL("./tile.worker.ts", import.meta.url), { type: "module" });
      w.onmessage = (e: MessageEvent<TileResponse>) => this.onMessage(e.data);
      this.workers.push(w);
      this.loadsOn.push(0);
      this.buildsOn.push(0);
      this.send(i, { type: "setup", runways });
    }
    const [x0, y0, x1, y1] = this.manifest.files[this.manifest.rootZ];
    const roots: Family[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) roots.push(this.family(this.manifest.rootZ, x, y));
    await new Promise<void>((resolve, reject) => {
      this.onRoot = () => {
        const ready = roots.filter((f) => f.state === "ready").length;
        onProgress(ready / roots.length);
        if (this.disposed || ready === roots.length) resolve();
        else if (roots.some((f) => f.failures > 3)) reject(new Error("Couldn't download the map. Check your connection and reload."));
        else for (const f of roots) {
          if (f.state !== "new" || f.retryAt < 0) continue;
          if (!f.failures) { this.load(f); continue; }
          f.retryAt = -1; // one retry timer at a time
          setTimeout(() => { if (!this.disposed) this.load(f); }, 400 * 2 ** f.failures);
        }
      };
      this.onRoot();
    });
    this.onRoot = null;
    this.startedAt = performance.now();
  }
  private onRoot: (() => void) | null = null;

  get materials(): THREE.Material[] {
    return this.look ? [this.look.material, this.look.buildings.material, this.look.trees.material] : [];
  }

  setQuality(q: TerrainQuality): void {
    this.quality = q;
    if (this.look) {
      this.look.uSplit.value = q.split;
      this.look.buildings.setRange(q.buildings.range);
      this.look.trees.setRange(q.woods.range, q.woods.share);
      this.look.uBoxes.value = q.buildings.share < 1 ? 0 : 1;
    }
    this.dirty = true;
  }

  setSun(dir: THREE.Vector3): void {
    this.sun = [dir.x, dir.y, dir.z];
    this.sunVersion++;
    this.dirty = true;
  }

  // ---------------------------------------------------------------- ground

  /** The finest loaded tile at a place. */
  private tileAt(x: number, z: number): Tile | null {
    const u = (x - this.frame.x0) / this.frame.size, v = (z - this.frame.z0) / this.frame.size;
    for (let l = this.manifest.maxZ; l > this.manifest.rootZ; l--) {
      const n = 2 ** l, t = this.tiles.get(tileKey(l, Math.floor(u * n), Math.floor(v * n)));
      if (t) return t;
    }
    return null;
  }

  heightAt(x: number, z: number): number {
    const t = this.tileAt(x, z);
    if (!t) return 0;
    const s = tileSize(this.frame, t.z);
    return sampleTile(t.heights, ((x - this.frame.x0) / s - t.x) * CELLS, ((z - this.frame.z0) / s - t.y) * CELLS);
  }

  baseHeight(x: number, z: number): number {
    return this.heightAt(x, z);
  }

  /** True when the ground here is loaded as finely as the map has it (collision is exact). */
  finestAt(x: number, z: number): boolean {
    return !this.inBounds(x, z) || this.tileAt(x, z)?.z === this.manifest.maxZ;
  }

  normalAt<T extends { x: number; y: number; z: number }>(x: number, z: number, out: T, eps = 6): T {
    const nx = this.heightAt(x - eps, z) - this.heightAt(x + eps, z), ny = 2 * eps, nz = this.heightAt(x, z - eps) - this.heightAt(x, z + eps);
    const len = Math.hypot(nx, ny, nz);
    out.x = nx / len; out.y = ny / len; out.z = nz / len;
    return out;
  }

  /** Rivers and lakes come with the land cover data. */
  waterAt(): number {
    return 0;
  }

  /** Inside the full-detail area, which follows the border, and at least margin from its edge (corners count as straight edges). */
  inBounds(x: number, z: number, margin = 0): boolean {
    const d = this.manifest.detail, s = tileSize(this.frame, d.z);
    const has = (px: number, pz: number) => hasFile(this.manifest, d.z, Math.floor((px - this.frame.x0) / s), Math.floor((pz - this.frame.z0) / s));
    return has(x, z) && (!margin || (has(x - margin, z) && has(x + margin, z) && has(x, z - margin) && has(x, z + margin)));
  }

  // ---------------------------------------------------------------- streaming

  /** Also keeps the ground around a place the camera is about to jump to (the next flight's start), or stops that. */
  prepare(x: number, z: number): void;
  prepare(none: null): void;
  prepare(x: number | null, z = 0): void {
    if (x === null) this.next = null;
    else if (this.next?.x !== x || this.next.z !== z) this.next = { x, z };
  }

  update(camX: number, camZ: number, camY: number, velX: number, velZ: number): void {
    const c = this.cam, now = performance.now();
    c.x = camX; c.z = camZ; c.y = camY; c.vx = velX; c.vz = velZ;
    if (!this.look || !this.quality) return;
    // ten times a second is plenty: blending between levels happens every frame on the GPU
    if (!this.dirty && now - this.lastPass < 100) return;
    this.lastPass = now;
    this.dirty = false;
    this.pass++;
    const alt = Math.max(0, camY - this.heightAt(camX, camZ));
    this.look.uAlt.value = alt;
    const [x0, y0, x1, y1] = this.manifest.files[this.manifest.rootZ];
    const wanted: Family[] = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      this.want(this.manifest.rootZ, x, y, alt, wanted);
      this.draw(this.manifest.rootZ, x, y, null, alt);
    }
    const range = this.quality.buildings.range;
    for (const t of this.tiles.values()) {
      const on = t.drawn === this.pass;
      if (t.mesh) t.mesh.visible = on;
      if (!on && this.pass - t.drawn > 50) this.dropPictures(t);
      if (t.z === this.manifest.maxZ) this.wood(t, on, alt);
      if (!t.land.buildings) continue;
      // fewer, and only the bigger ones, toward the edge of the range
      const near = on ? 1 - tileDistance(this.frame, t.z, t.x, t.y, camX, camZ, alt) / range : 0;
      if (near > 0 && !t.houses) this.build3d(t);
      if (!t.houses) continue;
      t.houses.visible = near > 0;
      const n = t.land.main, rest = t.land.buildings.at.length / 4 - n, close = 1 - (1 - near) / REST_RANGE;
      const main = Math.ceil(n * this.quality.buildings.share * Math.min(1, near * 1.6));
      (t.houses.geometry as THREE.InstancedBufferGeometry).instanceCount = main < n ? main : n + Math.ceil(rest * Math.min(1, Math.max(0, close * 2)));
      if (near <= 0 && this.pass - t.drawn > 50) this.dropHouses(t);
    }
    this.schedule(wanted, now);
    this.evict();
  }

  /** Plants, shows and clears a full-detail tile's trees. */
  private wood(t: Tile, on: boolean, alt: number): void {
    const look = this.look!.trees, { range } = this.quality!.woods, size = tileSize(this.frame, t.z);
    const d = tileDistance(this.frame, t.z, t.x, t.y, this.cam.x, this.cam.z, alt);
    if (t.trees) {
      look.show(t.trees, size, this.cam.x, this.cam.y, this.cam.z, on);
      if (d > range + 2 * PLANT_AHEAD) this.dropTrees(t);
    } else if (on && !t.planting && d < range + PLANT_AHEAD && this.byPlant.size < MAX_PLANTING) {
      t.planting = this.nextId++;
      this.byPlant.set(t.planting, t);
      this.send(this.leastBusy(this.buildsOn), { type: "plant", id: t.planting, tile: this.placed(t), cover: t.land.cover, mask: t.land.mask, town: t.land.town });
    }
  }

  private dropTrees(t: Tile): void {
    if (!t.trees) return;
    for (const b of t.trees) this.group.remove(b.mesh);
    this.look!.trees.free(t.trees);
    t.trees = null;
  }

  private build3d(t: Tile): void {
    const size = tileSize(this.frame, t.z), m = this.look!.buildings.make(t.land.buildings!, size);
    m.position.set(this.frame.x0 + t.x * size, 0, this.frame.z0 + t.y * size);
    m.updateMatrix();
    t.houses = m;
    this.group.add(m);
  }

  private dropHouses(t: Tile): void {
    if (!t.houses) return;
    this.group.remove(t.houses);
    this.look!.buildings.free(t.houses);
    t.houses = null;
  }

  private dropPictures(t: Tile): void {
    t.mask?.dispose();
    t.town?.dispose();
    t.mask = t.town = null;
  }

  private picture(data: Uint8Array): THREE.DataTexture {
    const side = Math.sqrt(data.length / 2), tex = new THREE.DataTexture(data, side, side, THREE.RGFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  /** Shows a tile's rivers, roads and roofs just before it is drawn. All tiles share one material. */
  private showMask(t: Tile): void {
    const { uMask, uTown } = this.look!;
    if (t.land.mask && !t.mask) t.mask = this.picture(t.land.mask);
    if (t.land.town && !t.town) t.town = this.picture(t.land.town);
    const mask = t.mask ?? this.blank, town = t.town ?? this.blank;
    if (uMask.value === mask && uTown.value === town) return;
    uMask.value = mask;
    uTown.value = town;
    this.look!.material.uniformsNeedUpdate = true;
  }

  /** Lists the families needed around the camera and along the next seconds of flight, loaded or not. */
  private want(z: number, x: number, y: number, alt: number, out: Family[]): void {
    const m = this.manifest, c = this.cam;
    if (z >= m.maxZ || !hasFile(m, z, x, y)) return;
    const d = tileDistance(this.frame, z, x, y, c.x, c.z, alt);
    const ahead = tileDistance(this.frame, z, x, y, c.x + c.vx * LOOK_AHEAD, c.z + c.vz * LOOK_AHEAD, alt);
    const next = this.next ? tileDistance(this.frame, z, x, y, this.next.x, this.next.z, 0) : Infinity;
    if (z > m.rootZ && Math.min(d, ahead, next) >= this.quality!.split * tileSize(this.frame, z)) return;
    const f = this.family(z, x, y);
    f.wanted = this.pass;
    f.dist = Math.min(d, ahead + 500, next + 5000); // what is on screen comes first
    out.push(f);
    for (let k = 0; k < 4; k++) this.want(z + 1, x * 2 + (k & 1), y * 2 + (k >> 1), alt, out);
  }

  /** Marks what to show: the children when all four have a mesh and are close enough, else the tile itself. */
  private draw(z: number, x: number, y: number, tile: Tile | null, alt: number): void {
    const near = !tile || tileDistance(this.frame, z, x, y, this.cam.x, this.cam.z, alt) < this.quality!.split * tileSize(this.frame, z);
    const f = near ? this.families.get(tileKey(z, x, y)) : undefined;
    if (f?.state === "ready" && f.tiles.every((t) => t.mesh)) for (const t of f.tiles) this.draw(t.z, t.x, t.y, t, alt);
    else if (tile) tile.drawn = this.pass;
  }

  private family(z: number, x: number, y: number): Family {
    const key = tileKey(z, x, y);
    let f = this.families.get(key);
    if (!f) {
      f = { key, z, x, y, state: "new", loadId: 0, worker: 0, tiles: [], wanted: 0, dist: 0, failures: 0, retryAt: 0 };
      this.families.set(key, f);
    }
    return f;
  }

  private schedule(wanted: Family[], now: number): void {
    // downloads nobody needs any more make room for ones that are
    for (const f of this.byLoad.values()) if (f.wanted !== this.pass && f.z > this.manifest.rootZ) this.send(f.worker, { type: "cancel", id: f.loadId });
    // coarse first (something to see everywhere), then nearest
    wanted.sort((a, b) => a.z - b.z || a.dist - b.dist);
    let pending = 0, builds = 0;
    for (const f of wanted) {
      if (f.state === "ready") {
        for (const t of f.tiles) {
          if (!t.mesh) pending++;
          if (!t.building && (!t.mesh || t.sun !== this.sunVersion) && builds >= 0) builds = this.build(t) ? builds + 1 : -1;
        }
      } else {
        pending += 4;
        if (f.state === "new" && now >= f.retryAt && this.byLoad.size < MAX_LOADS) this.load(f);
      }
    }
    if (!this.started) {
      this.mostPending = Math.max(this.mostPending, pending);
      this.initialProgress = Math.max(this.initialProgress, 1 - pending / this.mostPending);
      if (pending === 0 || now - this.startedAt > START_TIMEOUT) {
        this.started = true;
        this.initialProgress = 1;
        this.onInitialReady?.();
      }
    }
  }

  private leastBusy(counts: number[]): number {
    let best = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i] < counts[best]) best = i;
    return best;
  }

  private send(worker: number, m: TileRequest): void {
    this.workers[worker].postMessage(m);
  }

  private load(f: Family): void {
    f.state = "loading";
    f.loadId = this.nextId++;
    f.worker = this.leastBusy(this.loadsOn);
    this.loadsOn[f.worker]++;
    this.byLoad.set(f.loadId, f);
    const side = tileSize(this.frame, f.z);
    this.send(f.worker, {
      type: "load", id: f.loadId, x: this.frame.x0 + f.x * side, z: this.frame.z0 + f.y * side, size: side / 2, zoom: f.z + 1, mask: this.quality!.split < 1.5 ? 128 : 256, town: this.quality!.split < 1.5 ? 256 : 512, quantum: this.manifest.quantum[f.z + 1],
      extra: [0, 1, 2, 3].map((k) => {
        const name = `${f.x * 2 + (k & 1)}-${f.y * 2 + (k >> 1)}`;
        return f.z + 1 === this.manifest.maxZ && this.quality!.buildings.share === 1 && HOUSES.tiles.has(name) ? new URL(`${HOUSES.url}/${name}.bin`, window.location.href).href : null;
      }),
      url: new URL(`${this.base}/${f.z}/${f.x}/${f.y}.bin`, window.location.href).href,
    });
  }

  private placed(t: Tile): PlacedTile {
    const size = tileSize(this.frame, t.z);
    return { heights: t.heights, x: this.frame.x0 + t.x * size, z: this.frame.z0 + t.y * size, size };
  }

  /** Asks a worker for a tile's mesh. False when all workers are busy. */
  private build(t: Tile): boolean {
    const w = this.leastBusy(this.buildsOn);
    if (this.buildsOn[w] >= MAX_BUILDS) return false;
    const parent = this.tiles.get(tileKey(t.z - 1, t.x >> 1, t.y >> 1));
    // the parent is on its way: wait, so the tile can blend into it
    if (!parent && t.z > this.manifest.rootZ + 1) return true;
    const around = parent ? [this.placed(parent)] : [];
    for (const up of [3, 5]) {
      const a = t.z - up > this.manifest.rootZ ? this.tiles.get(tileKey(t.z - up, t.x >> up, t.y >> up)) : undefined;
      if (a) around.push(this.placed(a));
    }
    t.building = this.nextId++;
    t.sun = this.sunVersion;
    this.byBuild.set(t.building, t);
    this.buildWorker.set(t.building, w);
    this.buildsOn[w]++;
    this.send(w, {
      type: "build", id: t.building, tile: this.placed(t), cover: t.land.cover, around, hasParent: !!parent, sun: this.sun });
    return true;
  }

  private onMessage(m: TileResponse): void {
    if (this.disposed) return;
    this.dirty = true;
    if (m.type === "loaded") {
      const f = this.byLoad.get(m.id);
      if (!f) return;
      this.byLoad.delete(m.id);
      this.loadsOn[f.worker]--;
      if (m.tiles) {
        this.stats.bytes += m.bytes;
        this.stats.files++;
        f.state = "ready";
        f.failures = 0;
        f.tiles = m.tiles.map((land, k) => {
          const z = f.z + 1, x = f.x * 2 + (k & 1), y = f.y * 2 + (k >> 1), key = tileKey(z, x, y);
          const t: Tile = { key, z, x, y, heights: land.heights, land, mask: null, town: null, houses: null, mesh: null, building: 0, sun: 0, trees: null, planting: 0, drawn: 0 };
          this.tiles.set(key, t);
          return t;
        });
      } else {
        f.state = "new";
        if (!m.aborted) {
          this.stats.failed++;
          f.failures++;
          f.retryAt = performance.now() + Math.min(20000, 500 * 2 ** f.failures);
        }
      }
      this.onRoot?.();
      return;
    }
    if (m.type === "planted") {
      const t = this.byPlant.get(m.id);
      this.byPlant.delete(m.id);
      if (!t) return; // dropped meanwhile
      const size = tileSize(this.frame, t.z);
      t.planting = 0;
      t.trees = m.woods ? this.look!.trees.make(m.woods, this.frame.x0 + t.x * size, this.frame.z0 + t.y * size, size) : [];
      for (const b of t.trees) this.group.add(b.mesh);
      return;
    }
    const w = this.buildWorker.get(m.id);
    if (w !== undefined) { this.buildsOn[w]--; this.buildWorker.delete(m.id); }
    const t = this.byBuild.get(m.id);
    this.byBuild.delete(m.id);
    if (!t) return; // dropped meanwhile
    t.building = 0;
    const size = tileSize(this.frame, t.z);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", this.grid);
    geo.setAttribute("hm", new THREE.BufferAttribute(m.hm, 2));
    geo.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3, true));
    geo.setAttribute("shade", new THREE.BufferAttribute(m.shade, 4, true));
    geo.setAttribute("cover", new THREE.BufferAttribute(m.cover, 4, true));
    geo.setIndex(this.index);
    // in mesh units: x and z are scaled by the tile's size (three scales the radius by the largest axis)
    const half = (m.maxY - m.minY) / 2;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.5, m.minY + half, 0.5), Math.hypot(size * 0.7072, half + 250) / size);
    if (t.mesh) {
      this.release(t.mesh);
      t.mesh.geometry = geo;
    } else {
      t.mesh = new THREE.Mesh(geo, this.look!.material);
      t.mesh.onBeforeRender = () => this.showMask(t);
      t.mesh.position.set(this.frame.x0 + t.x * size, 0, this.frame.z0 + t.y * size);
      t.mesh.scale.set(size, 1, size);
      t.mesh.matrixAutoUpdate = false;
      t.mesh.updateMatrix();
      t.mesh.visible = false;
      this.group.add(t.mesh);
    }
  }

  /** Frees a mesh's own buffers but keeps the grid and index that every tile shares. */
  private release(mesh: THREE.Mesh): void {
    const g = mesh.geometry;
    g.deleteAttribute("position");
    g.setIndex(null);
    g.dispose();
  }

  /** Drops the longest-unused families once there are too many, finest first. */
  private evict(): void {
    const cap = this.quality!.split < 1.5 ? 110 : 170;
    let ready = 0;
    for (const f of this.families.values()) if (f.state === "ready") ready++;
    if (ready <= cap && this.families.size < 2000) return;
    const old = [...this.families.values()].filter((f) => f.wanted !== this.pass && f.state !== "loading" && f.z > this.manifest.rootZ)
      .sort((a, b) => b.z - a.z || a.wanted - b.wanted);
    for (const f of old) {
      if (f.state === "new") { this.families.delete(f.key); continue; }
      if (ready <= cap) continue;
      if (f.tiles.some((t) => this.families.get(t.key)?.state === "ready" || this.families.get(t.key)?.state === "loading")) continue;
      for (const t of f.tiles) {
        if (t.mesh) { this.group.remove(t.mesh); this.release(t.mesh); }
        this.dropPictures(t);
        this.dropHouses(t);
        this.dropTrees(t);
        if (t.building) this.byBuild.delete(t.building);
        if (t.planting) this.byPlant.delete(t.planting);
        this.tiles.delete(t.key);
      }
      this.families.delete(f.key);
      this.stats.evicted++;
      ready--;
    }
  }

  forEachTrees(): void {}

  get visibleChunks(): number {
    let n = 0;
    for (const t of this.tiles.values()) if (t.mesh?.visible) n++;
    return n;
  }

  get loadedTiles(): number {
    return this.tiles.size;
  }

  /** Files still downloading. */
  get loading(): number {
    return this.byLoad.size;
  }

  dispose(): void {
    this.disposed = true;
    this.onRoot?.();
    for (const w of this.workers) w.terminate();
    for (const t of this.tiles.values()) {
      if (t.mesh) this.release(t.mesh);
      this.dropPictures(t);
      this.dropHouses(t);
      this.dropTrees(t);
    }
    this.look?.buildings.dispose();
    this.look?.trees.dispose();
    this.tiles.clear();
    this.families.clear();
    this.byLoad.clear();
    this.byBuild.clear();
    this.group.clear();
  }
}

/** The vertex grid every tile shares, one unit wide: interior, then the four skirt edges. */
function tileGrid(): Float32Array {
  const n = CELLS + 1, out: number[] = [];
  const put = (i: number, j: number) => out.push(i / CELLS, 0, j / CELLS);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) put(i, j);
  for (let i = 0; i < n; i++) put(i, 0);
  for (let i = 0; i < n; i++) put(i, CELLS);
  for (let j = 0; j < n; j++) put(0, j);
  for (let j = 0; j < n; j++) put(CELLS, j);
  return new Float32Array(out);
}
