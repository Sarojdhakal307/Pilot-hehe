/** Triangles of a res x res vertex grid followed by four skirt edges (top, bottom, left, right). */
export function gridIndex(res: number): Uint16Array {
  const n = res + 1;
  const tris: number[] = [];
  for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
    const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
    tris.push(a, c, b, b, c, d);
  }
  // skirt strips: top row edge (j=0), bottom (j=res), left (i=0), right (i=res)
  const base = n * n;
  const strip = (start: number, edgeIndex: (k: number) => number, flip: boolean) => {
    for (let k = 0; k < res; k++) {
      const t0 = edgeIndex(k), t1 = edgeIndex(k + 1), s0 = start + k, s1 = start + k + 1;
      if (flip) tris.push(t0, t1, s0, t1, s1, s0);
      else tris.push(t0, s0, t1, t1, s0, s1);
    }
  };
  strip(base, (k) => k, false);
  strip(base + n, (k) => res * n + k, true);
  strip(base + 2 * n, (k) => k * n, true);
  strip(base + 3 * n, (k) => k * n + res, false);
  return new Uint16Array(tris);
}
