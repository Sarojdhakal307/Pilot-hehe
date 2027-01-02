import * as THREE from "three";
import { FOG_GLSL, HASH_GLSL } from "../effects/shaderlib";
import type { Environment } from "../effects/environment";
import { WOOD_BLOCKS, type Woods } from "./woods";

/** Ranks run from 0 to this, so that the last trees are full-grown where the share is 1. */
const LAST = 0.88;
/** Share of a wood's trees drawn at a distance: all nearby, none at the range. */
const SHARE_GLSL = "clamp(1.35 * (1.0 - d / uRange), 0.0, 1.0)";
export const treeShare = (metres: number, range: number) => Math.min(1, Math.max(0, 1.35 * (1 - metres / range)));

const VERT = /* glsl */ `
attribute vec4 aTree; // x, y, z from the tile's corner, size (+2: conifer)
attribute float aRank; // the order in which trees appear
uniform float uCurve;
uniform float uRange;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vCol;
${HASH_GLSL}
void main() {
  vec3 base = (modelMatrix * vec4(aTree.xyz, 1.0)).xyz;
  vec2 flatRel = base.xz - cameraPosition.xz;
  float d = distance(base, cameraPosition), pine = step(1.9, aTree.w), size = aTree.w - 2.0 * pine;
  // trees grow out of the ground one by one as you come closer; the sparse far ones stand for more
  float share = ${SHARE_GLSL};
  size *= smoothstep(0.0, ${(1 - LAST).toFixed(2)}, share - aRank) * mix(1.45, 1.0, share);
  float r1 = hash12(aTree.xz), r2 = hash12(aTree.zx + 7.0), lump = hash12(vec2(float(gl_VertexID) * 3.7, r1 * 91.0));
  vec3 p = position, n = normal;
  float crown = step(4.0, p.y), up = clamp((p.y - 4.0) / 10.0, 0.0, 1.0);
  // one shape for both: a lumpy round crown, or a tall cone
  vec3 ball = vec3(p.x * (0.6 + 0.62 * lump), 4.0 + (p.y - 4.0) * (0.72 + 0.3 * r2 + 0.34 * fract(lump * 7.0)), p.z * (0.6 + 0.62 * lump));
  vec3 cone = vec3(p.x * mix(0.95, 0.12, up), mix(3.0, 19.0, up) * (0.9 + 0.2 * r2), p.z * mix(0.95, 0.12, up));
  p = mix(p, mix(ball, cone, pine), crown);
  n = normalize(mix(n, vec3(n.x, 0.45, n.z), pine * crown));
  float a = r1 * 6.283, c = cos(a), s = sin(a);
  vec3 local = aTree.xyz + vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c) * size;
  vNormal = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
  vWorld = (modelMatrix * vec4(local, 1.0)).xyz;
  vec3 leaf = mix(mix(vec3(0.047, 0.071, 0.028), vec3(0.074, 0.088, 0.038), r2 * r2), vec3(0.036, 0.058, 0.034), pine);
  // dark inside and below, lighter where the crown meets the sky
  vCol = mix(vec3(0.05, 0.038, 0.027), leaf * mix(0.45, 1.25, up) * (0.72 + 0.56 * lump), crown);
  gl_Position = projectionMatrix * (modelViewMatrix * vec4(local, 1.0) - viewMatrix * vec4(0.0, dot(flatRel, flatRel) * uCurve, 0.0, 0.0));
}
`;
const FRAG = /* glsl */ `
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vCol;
${FOG_GLSL}
void main() {
  vec3 N = normalize(vNormal);
  // leaves let some light through, so the shaded side is never flat
  float sun = max(dot(N, uSunDir), 0.0) * 0.85 + 0.15 * max(uSunDir.y, 0.0);
  vec3 c = vCol * (uSunColor * sun + mix(uAmbGround, uAmbSky, N.y * 0.5 + 0.5));
  gl_FragColor = vec4(applyFog(c, vWorld), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** One block of a tile's trees: its mesh, corner and lowest and highest point. */
export interface TreeBlock {
  mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  count: number; x: number; z: number; lo: number; hi: number;
}

/** Draws the streamed world's trees: thinned with distance by the shader, and culled block by block. */
export class TreeLook {
  readonly material: THREE.ShaderMaterial;
  private readonly range = { value: 1 };
  private share = 1;
  private readonly tree = treeShape();
  constructor(env: Environment, curve: number) {
    this.material = new THREE.ShaderMaterial({ uniforms: { ...env.uniforms, uCurve: { value: curve }, uRange: this.range }, vertexShader: VERT, fragmentShader: FRAG });
  }
  setRange(metres: number, share: number): void {
    this.range.value = Math.max(1, metres);
    this.share = share;
  }
  /** x, z: the tile's corner. */
  make(w: Woods, x: number, z: number, size: number): TreeBlock[] {
    const out: TreeBlock[] = [], side = size / WOOD_BLOCKS;
    for (let b = 0; b < WOOD_BLOCKS ** 2; b++) {
      const from = w.start[b], count = w.start[b + 1] - from;
      if (!count) continue;
      const at = w.at.slice(from * 4, (from + count) * 4), rank = new Float32Array(count);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < count; i++) { rank[i] = (i / count) * LAST; lo = Math.min(lo, at[i * 4 + 1]); hi = Math.max(hi, at[i * 4 + 1] + 30); }
      const g = new THREE.InstancedBufferGeometry(), bx = b % WOOD_BLOCKS, bz = Math.floor(b / WOOD_BLOCKS);
      g.setIndex(this.tree.index);
      g.setAttribute("position", this.tree.getAttribute("position"));
      g.setAttribute("normal", this.tree.getAttribute("normal"));
      g.setAttribute("aTree", new THREE.InstancedBufferAttribute(at, 4));
      g.setAttribute("aRank", new THREE.InstancedBufferAttribute(rank, 1));
      g.instanceCount = 0;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3((bx + 0.5) * side, (lo + hi) / 2, (bz + 0.5) * side), Math.hypot(side * 0.72, (hi - lo) / 2 + 10));
      const mesh = new THREE.Mesh(g, this.material);
      mesh.position.set(x, 0, z);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      mesh.visible = false;
      out.push({ mesh, count, x: x + bx * side, z: z + bz * side, lo, hi });
    }
    return out;
  }
  /** Sets how many trees the blocks draw for a camera at x, y, z. size: the tile's side. */
  show(blocks: TreeBlock[], size: number, x: number, y: number, z: number, on: boolean): void {
    const side = size / WOOD_BLOCKS;
    for (const b of blocks) {
      const d = Math.hypot(Math.max(b.x - x, 0, x - b.x - side), Math.max(b.lo - y, 0, y - b.hi), Math.max(b.z - z, 0, z - b.z - side));
      const n = on ? Math.ceil(b.count * Math.min(this.share, treeShare(d, this.range.value) / LAST)) : 0;
      b.mesh.visible = n > 0;
      b.mesh.geometry.instanceCount = n;
    }
  }
  /** Frees a tile's buffers but keeps the shared tree. */
  free(blocks: TreeBlock[]): void {
    for (const { mesh: { geometry: g } } of blocks) {
      g.deleteAttribute("position");
      g.deleteAttribute("normal");
      g.setIndex(null);
      g.dispose();
    }
  }
  dispose(): void {
    this.tree.dispose();
    this.material.dispose();
  }
}

/** A crown of 12 points between 4.5 and 13.5 m and a three-sided trunk: 26 triangles. */
function treeShape(): THREE.BufferGeometry {
  const t = (1 + Math.sqrt(5)) / 2, k = 1 / Math.hypot(1, t);
  const ico = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]];
  const pos: number[] = [], nor: number[] = [];
  for (const [x, y, z] of ico) { pos.push(x * k * 5, 9 + y * k * 5.3, z * k * 5); nor.push(x * k, y * k, z * k); }
  const idx = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
  for (let i = 0; i < 3; i++) for (const y of [-2, 3.9]) { const a = (i / 3) * Math.PI * 2; pos.push(Math.cos(a) * 0.5, y, Math.sin(a) * 0.5); nor.push(Math.cos(a), 0, Math.sin(a)); }
  for (let i = 0; i < 3; i++) { const a = 12 + i * 2, b = 12 + ((i + 1) % 3) * 2; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
