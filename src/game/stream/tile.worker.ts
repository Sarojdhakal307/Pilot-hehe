/// <reference lib="webworker" />
// Downloads, decodes and meshes streamed terrain tiles off the main thread.
import { buildTile } from "./build";
import { decodeTiles } from "./tiles";
import { decodeCover, decodeFeatures, drawMask, drawTown, joinBuildings, placeBuildings, splitFile } from "./features";
import { plantWoods } from "./woods";
import type { LoadedTile, TileRequest, TileResponse } from "./protocol";
import { gradeTile, stripWeight } from "../world/runway";
import type { RunwayWorld } from "../world/world";
import { AIRFIELD_ZOOM, isAirfield, kathmanduAirport, levelAprons, outlineCells, tidyCover, withoutOutlined } from "../world/airport";
import { REAL_PROJECTION } from "../geo/worlds";

const ctx = self as unknown as DedicatedWorkerGlobalScope;
/** A file that holds nothing but buildings. */
const ONLY_BUILDINGS = { lines: [], areas: [], rest: 0 };
const loads = new Map<number, AbortController>();
let runways: RunwayWorld[] = [];
const airport = kathmanduAirport(REAL_PROJECTION);

const unzip = async (packed: ArrayBuffer) =>
  new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

async function load({ id, url, quantum, x, z, size, zoom, mask, town, extra }: Extract<TileRequest, { type: "load" }>): Promise<void> {
  const ac = new AbortController();
  loads.set(id, ac);
  let tiles: LoadedTile[] | null = null, bytes = 0;
  try {
    const res = await fetch(url, { signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const packed = await res.arrayBuffer();
    bytes = packed.byteLength;
    // without them (a failed download) the city only has more gaps
    const more = await Promise.all(extra.map(async (at) => {
      const r = at ? await fetch(at, { signal: ac.signal }).catch(() => null) : null;
      return r?.ok ? unzip(await r.arrayBuffer()).catch(() => null) : null;
    }));
    const file = splitFile(await unzip(packed)), cover = decodeCover(file.cover), things = decodeFeatures(file.features);
    tiles = decodeTiles(file.heights, quantum).map((heights, k) => {
      const at = { x: x + (k & 1) * size, z: z + (k >> 1) * size, size }, strip = runways.find((r) => r.id === "kathmandu");
      if (strip) levelAprons(airport, strip, { ...at, heights });
      gradeTile({ ...at, heights }, runways);
      if (zoom >= AIRFIELD_ZOOM) tidyCover(airport, at, cover[k]);
      // the airport's own buildings are drawn with their outlines, not as boxes
      const mapped = zoom === 14 ? placeBuildings(file.features, things, k, heights, cover[k], size) : null, main = withoutOutlined(airport, at, mapped);
      const rest = more[k] ? withoutOutlined(airport, at, placeBuildings(more[k], ONLY_BUILDINGS, 0, heights, cover[k], size)) : null, buildings = joinBuildings(main, rest);
      return {
        heights, cover: cover[k], mask: zoom >= 13 ? drawMask(things, k, mask, size) : null,
        buildings, main: (main?.at.length ?? 0) / 4, town: drawTown(outlineCells(airport, at, buildings), town, size),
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
  if (m.type === "setup") runways = m.runways;
  else if (m.type === "load") void load(m);
  else if (m.type === "cancel") loads.get(m.id)?.abort();
  else if (m.type === "plant") {
    const woods = plantWoods({ ...m, clear: (x, z) => isAirfield(airport, x, z) || runways.some((r) => stripWeight(r, x, z, 60) > 0) });
    const out: TileResponse = { type: "planted", id: m.id, woods };
    ctx.postMessage(out, woods ? [woods.at.buffer, woods.start.buffer] : []);
  } else {
    const t = buildTile(m.tile, m.around, m.hasParent, m.sun, m.cover);
    const out: TileResponse = { type: "built", id: m.id, ...t };
    ctx.postMessage(out, [t.hm.buffer, t.normals.buffer, t.shade.buffer, t.cover.buffer]);
  }
};
