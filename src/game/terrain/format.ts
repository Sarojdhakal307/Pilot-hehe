import type { TerrainHeader } from "./heightfield";

export interface DecodedTerrain {
  header: TerrainHeader;
  heights: Float32Array;
  water: Uint8Array;
}

/** Downloads the gzipped terrain file with progress, then decompresses and decodes it. */
export async function loadTerrain(url: string, onProgress: (f: number) => void, signal?: AbortSignal): Promise<DecodedTerrain> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) throw new Error(`Terrain download failed (${res.status})`);
  const total = Number(res.headers.get("content-length")) || 1975000;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  let packed = new Uint8Array(got);
  let o = 0;
  for (const p of parts) { packed.set(p, o); o += p.length; }
  // Some hosts transparently decompress .bin responses; only gunzip if the gzip magic is present.
  if (packed[0] === 0x1f && packed[1] === 0x8b) {
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
    packed = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return decodeTerrain(packed);
}

export function decodeTerrain(buf: Uint8Array): DecodedTerrain {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const magic = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  if (magic !== "HJT1") throw new Error("Terrain file is corrupt (bad magic)");
  const cols = dv.getUint32(8, true), rows = dv.getUint32(12, true);
  const f = (q: number) => dv.getFloat32(16 + q * 4, true);
  const header: TerrainHeader = {
    cols, rows, cell: f(0), minX: f(1), minZ: f(2), lonW: f(3), latN: f(4), dLon: f(5), dLat: f(6), compression: f(7),
  };
  const hLen = dv.getUint32(48, true), wLen = dv.getUint32(52, true);
  const heights = new Float32Array(cols * rows);
  let p = 56;
  const end = 56 + hLen;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let z = 0, shift = 0, b: number;
      do { b = buf[p++]; z |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80);
      const r = (z >>> 1) ^ -(z & 1);
      const k = j * cols + i;
      let pred = 0;
      if (i > 0 && j > 0) {
        const a = heights[k - 1], bb = heights[k - cols], c = heights[k - cols - 1];
        const lo = a < bb ? a : bb, hi = a < bb ? bb : a;
        pred = a + bb - c;
        pred = pred < lo ? lo : pred > hi ? hi : pred;
      } else if (i > 0) pred = heights[k - 1];
      else if (j > 0) pred = heights[k - cols];
      heights[k] = pred + r;
    }
  }
  if (p !== end) throw new Error("Terrain file is corrupt (length mismatch)");
  const water = buf.slice(end, end + wLen);
  return { header, heights, water };
}
