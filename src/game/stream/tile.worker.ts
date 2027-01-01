/// <reference lib="webworker" />
// Downloads, decodes and meshes streamed terrain tiles off the main thread.
import { buildTile, placedSampler } from "./build";
import { decodeTiles } from "./tiles";
import type { TileRequest, TileResponse } from "./protocol";
import { placeTrees } from "../terrain/scatter";
import { gradeTile, stripWeight } from "../world/runway";
import type { RunwayWorld } from "../world/world";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const loads = new Map<number, AbortController>();
let cities: Float32Array = new Float32Array(0);
let runways: RunwayWorld[] = [];

async function load({ id, url, quantum, x, z, size }: Extract<TileRequest, { type: "load" }>): Promise<void> {
  const ac = new AbortController();
  loads.set(id, ac);
  let tiles: Float32Array[] | null = null, bytes = 0;
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const packed = await res.arrayBuffer();
    bytes = packed.byteLength;
    const raw = new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip")));
    tiles = decodeTiles(new Uint8Array(await raw.arrayBuffer()), quantum);
    tiles.forEach((heights, k) => gradeTile({ heights, x: x + (k & 1) * size, z: z + (k >> 1) * size, size }, runways));
  } catch {
    // reported as tiles: null; the main thread keeps the coarser terrain and tries again
  }
  loads.delete(id);
  const out: TileResponse = { type: "loaded", id, tiles, bytes, aborted: ac.signal.aborted };
  ctx.postMessage(out, tiles ? tiles.map((t) => t.buffer) : []);
}

ctx.onmessage = (e: MessageEvent<TileRequest>) => {
  const m = e.data;
  if (m.type === "setup") { cities = m.cities; runways = m.runways; }
  else if (m.type === "load") void load(m);
  else if (m.type === "cancel") loads.get(m.id)?.abort();
  else {
    const t = buildTile(m.tile, m.around, m.hasParent, m.sun);
    let trees: Float32Array | null = null;
    if (m.trees > 0) {
      const at = placedSampler(m.tile, m.around);
      trees = placeTrees({ baseHeight: at, heightAt: at, waterAt: () => 0, flatness: (x, z) => runways.reduce((f, r) => Math.max(f, stripWeight(r, x, z, 40)), 0) }, cities, m.tile.x, m.tile.z, m.tile.size, m.trees);
    }
    const out: TileResponse = { type: "built", id: m.id, ...t, trees };
    const move: Transferable[] = [t.hm.buffer, t.normals.buffer, t.shade.buffer];
    if (trees) move.push(trees.buffer);
    ctx.postMessage(out, move);
  }
};
