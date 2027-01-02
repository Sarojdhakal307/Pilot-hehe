// Cuts Kathmandu airport out of the OpenStreetMap extract that build-world.mjs downloads, and writes
// src/game/world/airports/kathmandu.json: boundary, taxiways, aprons, service roads, stands and the true outlines of
// the bigger buildings. Run it again only to refresh the data: node scripts/build-airport.mjs
//
// All positions are whole millionths of a degree from `origin`, as flat lists of lon, lat.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Reader, blocks, parseBlock, stringTable, tagsOf } from "./world/osm.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const ORIGIN = [85.3585, 27.6955], BOX = { w: 85.343, e: 85.375, s: 27.672, n: 27.717 };
/** Hangars beside the maintenance, military and army aprons (the map only says "building"). */
const HANGAR_SPOTS = [[85.3590, 27.7037], [85.3588, 27.7031], [85.3583, 27.7046], [85.3633, 27.6965]];
/** The cargo complex's two big sheds. */
const SHED_SPOTS = [[85.3524, 27.6887], [85.3516, 27.6880]];
/** Smallest building drawn with its own outline (m2); the rest stay boxes from the map tiles. */
const SMALLEST = 260;

const nodes = new Map(), ways = [], tagged = [];
const fd = fs.openSync(path.join(ROOT, "scripts", ".cache", "osm", "nepal.osm.pbf"), "r");
for (const { data } of blocks(fd)) {
  const b = parseBlock(data);
  let s = null;
  const S = () => (s ??= stringTable(b.strings));
  for (const g of b.groups) g.each((f, v) => {
    if (f === 2) {
      const part = {};
      v.each((k, w) => { part[k] = w; });
      const ids = part[1].all(true, true), lat = part[8].all(true, true), lon = part[9].all(true, true), kv = part[10]?.all() ?? [];
      for (let i = 0, k = 0; i < ids.length; i++) {
        const from = k;
        if (kv.length) { while (kv[k]) k += 2; k++; }
        const x = 1e-9 * (b.lon0 + b.gran * lon[i]), y = 1e-9 * (b.lat0 + b.gran * lat[i]);
        if (x < BOX.w || x > BOX.e || y < BOX.s || y > BOX.n) continue;
        nodes.set(ids[i], [x, y]);
        if (k - 1 > from) {
          const t = {};
          for (let j = from; j < k - 1; j += 2) t[S()[kv[j]]] = S()[kv[j + 1]];
          if (t.aeroway) tagged.push({ t, p: [x, y] });
        }
      }
    } else if (f === 3) {
      let keys = [], vals = [], refs = null;
      v.each((k, w) => { if (k === 2) keys = w.all(); else if (k === 3) vals = w.all(); else if (k === 8) refs = w; });
      const r = refs?.all(true, true) ?? [];
      if (r.some((n) => nodes.has(n))) ways.push({ t: tagsOf(keys, vals, S()), p: r.map((n) => nodes.get(n)).filter(Boolean), closed: r.length > 3 && r[0] === r[r.length - 1] });
    }
  });
}
fs.closeSync(fd);

// metres east and south of the origin
const KX = 111320 * Math.cos(ORIGIN[1] * Math.PI / 180), KY = 110800;
const m = ([x, y]) => [(x - ORIGIN[0]) * KX, (ORIGIN[1] - y) * KY], deg = ([x, y]) => [ORIGIN[0] + x / KX, ORIGIN[1] - y / KY];
const near = (p, list, d) => list.some((q) => Math.hypot(m(p)[0] - m(q)[0], m(p)[1] - m(q)[1]) < d);
const inside = ([x, y], ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c;
  }
  return c;
};
const area = (ring) => Math.abs(ring.map(m).reduce((s, a, i, r) => { const b = r[(i + 1) % r.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0)) / 2;
/** Middle of the rectangle along the longest wall: what the map tiles store for a building. */
const middle = (ring) => {
  const p = ring.map(m);
  let best = 0, ang = 0;
  for (let i = 1; i < p.length; i++) { const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], l = dx * dx + dy * dy; if (l > best) { best = l; ang = Math.atan2(dy, dx); } }
  const c = Math.cos(ang), s = Math.sin(ang), A = p.map(([x, y]) => x * c + y * s), B = p.map(([x, y]) => y * c - x * s);
  const a = (Math.min(...A) + Math.max(...A)) / 2, b = (Math.min(...B) + Math.max(...B)) / 2;
  return deg([a * c - b * s, a * s + b * c]);
};
const flat = (ps) => ps.flatMap(([x, y]) => [Math.round((x - ORIGIN[0]) * 1e6), Math.round((y - ORIGIN[1]) * 1e6)]);
const open = (ring) => ring.slice(0, -1);

const boundary = ways.find((w) => w.t.aeroway === "aerodrome" && w.t.iata === "KTM").p, mine = (w) => inside(w.p[0], boundary);
const of = (kind) => ways.filter((w) => w.t.aeroway === kind);
const taxiways = of("taxiway").map((w) => ({ width: parseFloat(w.t.width) || 0, line: flat(w.p) }));
const aprons = of("apron").filter((w) => w.closed).map((w) => flat(open(w.p)));
const roads = ways.filter((w) => w.t.highway === "service" && mine(w) && !w.t.tunnel).map((w) => flat(w.p));
const parking = ways.filter((w) => w.t.amenity === "parking" && w.closed && mine(w)).map((w) => flat(open(w.p)));

const buildings = [];
for (const w of ways) {
  const kind = w.t.aeroway === "terminal" ? "terminal" : w.t.aeroway === "tower" ? "tower" : null;
  if (!w.closed || !(kind || mine(w)) || !(kind || w.t.building) || (!kind && w.t.building !== "hangar" && area(w.p) < SMALLEST)) continue;
  const c = middle(w.p), what = kind ?? (w.t.building === "hangar" || near(c, HANGAR_SPOTS, 40) && area(w.p) > 1000 ? "hangar" : near(c, SHED_SPOTS, 60) && area(w.p) > 2500 ? "shed" : "block");
  buildings.push({ kind: what, name: w.t.name, height: parseFloat(w.t.height) || undefined, levels: parseFloat(w.t["building:levels"]) || undefined, at: flat([c]), ring: flat(open(w.p)) });
}

// stands: where a lead-in line stops at a gate, and the mapped parking positions; nose first
const gates = tagged.filter((n) => n.t.aeroway === "gate").map((n) => n.p), stands = [];
for (const w of of("taxiway")) {
  if (w.t.width || w.p.length > 4 || w.t.tunnel) continue;
  for (const p of [w.p, [...w.p].reverse()]) {
    const end = p[p.length - 1];
    if (near(end, gates, 75)) { stands.push({ kind: "airliner", line: flat([p[p.length - 2], end]) }); break; }
  }
}
for (const w of of("parking_position")) stands.push({ kind: "turboprop", line: flat(w.p.slice(-2)) });

const out = {
  id: "kathmandu", source: "OpenStreetMap contributors, ODbL", origin: ORIGIN, boundary: flat(open(boundary)), taxiways, aprons, roads, parking, buildings, stands,
  windsocks: flat(tagged.filter((n) => n.t.aeroway === "windsock").map((n) => n.p)),
};
const file = path.join(ROOT, "src", "game", "world", "airports", "kathmandu.json");
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out) + "\n");
console.log(`${file}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB`, { taxiways: taxiways.length, aprons: aprons.length, roads: roads.length, parking: parking.length, buildings: buildings.length, stands: stands.length });
for (const b of buildings) if (b.kind !== "block") console.log(b.kind, b.name ?? "", b.height ?? "");
for (const s of stands) console.log(s.kind, s.line.join());
