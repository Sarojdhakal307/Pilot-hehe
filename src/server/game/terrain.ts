// Server-side copy of the terrain, used only to build race gates identically to the browser.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { decodeTerrain } from "../../game/terrain/format";
import { HeightField, applyFlatZones } from "../../game/terrain/heightfield";
import { runwayZones } from "../../game/world/world";
import { COURSES, buildCourse, type BuiltCourse, type CourseId } from "../../game/race/courses";

export const TERRAIN_FILE = "public/terrain/nepal-v1.bin";

let hf: HeightField | null = null;
const cache = new Map<string, BuiltCourse>();

export function loadServerTerrain(root = process.cwd()): HeightField {
  if (hf) return hf;
  const raw = new Uint8Array(readFileSync(path.join(root, TERRAIN_FILE)));
  // the file is gzipped as a whole (magic 1f 8b), as served to browsers
  const bytes = raw[0] === 0x1f && raw[1] === 0x8b ? new Uint8Array(gunzipSync(raw)) : raw;
  const data = decodeTerrain(bytes);
  const zones = runwayZones(data.header);
  applyFlatZones(data.header, data.heights, zones);
  hf = new HeightField(data.header, data.heights, data.water, zones);
  return hf;
}

export function serverCourse(id: CourseId, laps: number): BuiltCourse {
  const key = `${id}:${laps}`;
  let c = cache.get(key);
  if (!c) {
    c = buildCourse(COURSES[id], loadServerTerrain(), laps);
    cache.set(key, c);
  }
  return c;
}
