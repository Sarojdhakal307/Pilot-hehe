// Map projections: the only place where longitude/latitude becomes world metres and back.
// World axes: x = east, z = south (north is -z), y = height above sea level. Pure TypeScript,
// shared by the browser, the terrain workers and the server.
import { DEG, RAD } from "../core/math";

export interface Projection {
  toWorld(lon: number, lat: number): { x: number; z: number };
  toGeo(x: number, z: number): { lon: number; lat: number };
}

/** The linear lon/lat grid of a height file (the classic, compressed world). */
export interface GeoGrid {
  cell: number;
  minX: number;
  minZ: number;
  lonW: number;
  latN: number;
  dLon: number;
  dLat: number;
}

export function gridProjection(g: GeoGrid): Projection {
  return {
    toWorld: (lon, lat) => ({ x: g.minX + ((lon - g.lonW) / g.dLon) * g.cell, z: g.minZ + ((g.latN - lat) / g.dLat) * g.cell }),
    toGeo: (x, z) => ({ lon: g.lonW + ((x - g.minX) / g.cell) * g.dLon, lat: g.latN - ((z - g.minZ) / g.cell) * g.dLat }),
  };
}

/** WGS84 ellipsoid: semi-major axis (m) and first eccentricity squared. */
const WGS84_A = 6378137;
const WGS84_E2 = 0.00669437999014;

const mercY = (lat: number) => Math.asinh(Math.tan(lat * DEG));

/**
 * Web Mercator shrunk so that it is true to size near `trueLat`, with the world origin at lon0/lat0.
 * World axes line up with standard XYZ map tiles, so tiles need no resampling.
 */
export function mercatorProjection(lon0: number, lat0: number, trueLat: number): Projection {
  const r = WGS84_A * Math.cos(trueLat * DEG);
  const y0 = mercY(lat0);
  return {
    toWorld: (lon, lat) => ({ x: (lon - lon0) * DEG * r, z: (y0 - mercY(lat)) * r }),
    toGeo: (x, z) => ({ lon: lon0 + (x / r) * RAD, lat: Math.atan(Math.sinh(y0 - z / r)) * RAD }),
  };
}

/** Real (WGS84) metres per degree of longitude and latitude at a latitude. */
export function metresPerDegree(lat: number): { lon: number; lat: number } {
  const s = Math.sin(lat * DEG);
  const w = 1 - WGS84_E2 * s * s;
  return {
    lon: ((WGS84_A * Math.cos(lat * DEG)) / Math.sqrt(w)) * DEG,
    lat: ((WGS84_A * (1 - WGS84_E2)) / (w * Math.sqrt(w))) * DEG,
  };
}
