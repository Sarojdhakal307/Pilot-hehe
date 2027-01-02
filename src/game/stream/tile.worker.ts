/// <reference lib="webworker" />
// Downloads, decodes and meshes streamed terrain tiles off the main thread.
import { buildTile, placedSampler } from "./build";
import { CELLS, decodeTiles } from "./tiles";
import { LAND, decodeCover, decodeFeatures, drawMask, drawTown, placeBuildings, splitFile } from "./features";
import type { LoadedTile, TileRequest, TileResponse } from "./protocol";
import { placeTrees } from "../terrain/scatter";
import { gradeTile, stripWeight } from "../world/runway";
import type { RunwayWorld } from "../world/world";
import { AIRFIELD_ZOOM, kathmanduAirport, levelAprons, outlineCells, tidyCover, withoutOutlined } from "../world/airport";
import { REAL_PROJECTION } from "../geo/worlds";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const loads = new Map<number, AbortController>();
let cities: Float32Array = new Float32Array(0);
let runways: RunwayWorld[] = [];
const airport = kathmanduAirport(REAL_PROJECTION);

async function load({ id, url, quantum, x, z, size, zoom, mask, town }: Extract<TileRequest, { type: "load" }>): Promise<void> {
  const ac = new AbortController();
  loads.set(id, ac);
  let tiles: LoadedTile[] | null = null, bytes = 0;
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const packed = await res.arrayBuffer();
    bytes = packed.byteLength;
    const raw = new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip")));
    const file = splitFile(new Uint8Array(await raw.arrayBuffer())), cover = decodeCover(file.cover), things = decodeFeatures(file.features);
    tiles = decodeTiles(file.heights, quantum).map((heights, k) => {
      const at = { x: x + (k & 1) * size, z: z + (k >> 1) * size, size }, strip = runways.find((r) => r.id === "kathmandu");
      if (strip) levelAprons(airport, strip, { ...at, heights });
      gradeTile({ ...at, heights }, runways);
      if (zoom >= AIRFIELD_ZOOM) tidyCover(airport, at, cover[k]);
      // the airport's own buildings are drawn with their outlines, not as boxes
      const mapped = zoom === 14 ? placeBuildings(file.features, things, k, heights, cover[k], size) : null, buildings = withoutOutlined(airport, at, mapped);
      return {
        heights, cover: cover[k], mask: zoom >= 13 ? drawMask(things, k, mask, size) : null,
        buildings, town: drawTown(outlineCells(airport, at, buildings), town, size),
      };
    });
  } catch {
    // reported as tiles: null; the main thread keeps the coarser terrain and tries again
  }
  loads.delete(id);
  const out: TileResponse = { type: "loaded", id, tiles, bytes, aborted: ac.signal.aborted };
  ctx.postMessage(out, tiles ? tiles.flatMap((t) => [t.heights.buffer, t.cover.buffer, ...(t.mask ? [t.mask.buffer] : []), ...(t.town ? [t.town.buffer] : []), ...(t.buildings ? [t.buildings.at.buffer, t.buildings.size.buffer] : [])]) : []);
}

ctx.onmessage = (e: MessageEvent<TileRequest>) => {
  const m = e.data;
  if (m.type === "setup") { cities = m.cities; runways = m.runways; }
  else if (m.type === "load") void load(m);
  else if (m.type === "cancel") loads.get(m.id)?.abort();
  else {
    const t = buildTile(m.tile, m.around, m.hasParent, m.sun, m.cover);
    let trees: Float32Array | null = null;
    if (m.trees > 0) {
      const at = placedSampler(m.tile, m.around), cell = m.tile.size / CELLS;
      const classAt = (x: number, z: number) => m.cover[Math.min(CELLS, Math.max(0, Math.round((z - m.tile.z) / cell))) * (CELLS + 1) + Math.min(CELLS, Math.max(0, Math.round((x - m.tile.x) / cell)))];
      trees = placeTrees({ baseHeight: at, heightAt: at, waterAt: () => 0,
        flatness: (x, z) => runways.reduce((f, r) => Math.max(f, stripWeight(r, x, z, 40)), 0), forest: (x, z) => (classAt(x, z) === LAND.forest ? 1 : 0) }, cities, m.tile.x, m.tile.z, m.tile.size, m.trees);
    }
    const out: TileResponse = { type: "built", id: m.id, ...t, trees };
    const move: Transferable[] = [t.hm.buffer, t.normals.buffer, t.shade.buffer, t.cover.buffer];
    if (trees) move.push(trees.buffer);
    ctx.postMessage(out, move);
  }
};
