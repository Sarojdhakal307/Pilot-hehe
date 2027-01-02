// The Kathmandu Valley's buildings that the map files have no room for: those keep the 5,000 most visible
// per zoom-14 tile (MAX_BUILDINGS), and the city has up to 19,000.
//
//   node scripts/build-houses.mjs        → public/terrain/houses-v1/<x>-<y>.bin and src/game/world/houses.json
//
// Each file holds one tile's remaining buildings as encodeBuildings writes them, gzipped. Needs the same
// OpenStreetMap extract the map was built from (scripts/.cache/osm/nepal.osm.pbf, see build-world.mjs).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { readOsm } from "./world/osm.mjs";
import { MAX_BUILDINGS, encodeBuildings } from "./world/encode.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, "public", "terrain", "houses-v1");
/** Size of a zoom-14 tile in the game world, as in build-world.mjs. */
const TILE = (40075016.7 * Math.cos((27.8 * Math.PI) / 180)) / 2 ** 14;

// wider than the valley, so the tiles that are written are whole
const osm = readOsm(path.join(ROOT, "scripts", ".cache", "osm", "nepal.osm.pbf"), { w: 85.1, e: 85.62, s: 27.52, n: 27.88 });
const tiles = new Map();
for (let i = 0; i < osm.buildings.length; i += 6) {
  const b = osm.buildings.subarray(i, i + 6), k = `${Math.floor(b[0])}-${Math.floor(b[1])}`;
  if (!tiles.has(k)) tiles.set(k, []);
  tiles.get(k).push(b);
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const names = [];
let bytes = 0, count = 0;
for (const [name, list] of [...tiles].sort()) {
  const out = [], n = encodeBuildings(list, TILE, out, MAX_BUILDINGS, Infinity);
  if (!n) continue;
  const gz = zlib.gzipSync(Uint8Array.from(out), { level: 9 });
  fs.writeFileSync(path.join(OUT, `${name}.bin`), gz);
  names.push(name);
  bytes += gz.length;
  count += n;
}
fs.writeFileSync(path.join(ROOT, "src", "game", "world", "houses.json"), `${JSON.stringify(names)}\n`);
console.log(`${count} buildings in ${names.length} files, ${(bytes / 1e3).toFixed(0)} KB`);
