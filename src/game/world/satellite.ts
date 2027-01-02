// The Kathmandu Valley's ground colour, photographed by the Sentinel-2 satellites at 10 m per pixel.
// Two pictures made by scripts/build-satellite.mjs: fine brightness in one channel and coarse colour.
// The game is complete without them: until they arrive (or if they don't) the ground is drawn as elsewhere.
import * as THREE from "three";
import type { Projection } from "../geo/projection";

/** Must match scripts/build-satellite.mjs. */
export const SATELLITE = { lon: 85.36, lat: 27.7, width: 40960, height: 30720, url: "/terrain/kathmandu-sat-v1" };

/** North-west corner (world metres) and one over the size, as the ground shader wants it. */
export function satelliteRect(p: Projection): THREE.Vector4 {
  const c = p.toWorld(SATELLITE.lon, SATELLITE.lat);
  return new THREE.Vector4(c.x - SATELLITE.width / 2, c.z - SATELLITE.height / 2, 1 / SATELLITE.width, 1 / SATELLITE.height);
}

async function picture(url: string, format: THREE.PixelFormat, signal: AbortSignal): Promise<THREE.Texture> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  // decoded off the main thread, and untouched: these are numbers, not colours to be managed
  const image = await createImageBitmap(new Blob([await res.arrayBuffer()], { type: "image/webp" }), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const t = new THREE.Texture(image, undefined, undefined, undefined, THREE.LinearFilter, THREE.LinearMipmapLinearFilter, format, THREE.UnsignedByteType, 8);
  t.flipY = false; // the first row is north
  t.unpackAlignment = 1;
  t.onUpdate = () => { image.close(); t.onUpdate = null; };
  t.needsUpdate = true;
  return t;
}

/** fine: the full 10 m picture (16 MB of video memory instead of 4). */
export async function loadSatellite(fine: boolean, signal: AbortSignal): Promise<{ light: THREE.Texture; colour: THREE.Texture }> {
  const [light, colour] = await Promise.all([
    picture(`${SATELLITE.url}-light${fine ? "" : "-half"}.webp`, THREE.RedFormat, signal),
    picture(`${SATELLITE.url}-colour.webp`, THREE.RGBAFormat, signal),
  ]);
  return { light, colour };
}
