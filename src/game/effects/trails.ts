import * as THREE from "three";

const VERT = /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;
const FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  gl_FragColor = vec4(uColor, vAlpha);
  #include <colorspace_fragment>
}
`;

/**
 * A ribbon trail in a fixed-size ring buffer: wingtip vortices in hard turns and engine
 * contrails up high. One small buffer upload per frame, no allocations.
 */
export class Trail {
  readonly mesh: THREE.Mesh;
  private pts: Float32Array; // x y z wx wy wz intensity birth
  private head = 0;
  private count = 0;
  private positions: Float32Array;
  private alphas: Float32Array;
  private posAttr: THREE.BufferAttribute;
  private alphaAttr: THREE.BufferAttribute;
  private lastEmit = -1;
  private time = 0;

  constructor(private max: number, private width: number, private life: number, color: THREE.ColorRepresentation, private interval = 0.04) {
    this.pts = new Float32Array(max * 8);
    this.positions = new Float32Array(max * 2 * 3);
    this.alphas = new Float32Array(max * 2);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("position", this.posAttr);
    geo.setAttribute("aAlpha", this.alphaAttr);
    const idx: number[] = [];
    for (let i = 0; i < max - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) } }, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
  }

  clear(): void {
    this.count = 0;
    this.head = 0;
    this.mesh.geometry.setDrawRange(0, 0);
  }

  /** @param side unit vector giving the ribbon's width direction */
  update(dt: number, at: THREE.Vector3, side: THREE.Vector3, intensity: number): void {
    this.time += dt;
    if (this.time - this.lastEmit >= this.interval && (intensity > 0.01 || this.count > 0)) {
      this.lastEmit = this.time;
      const o = this.head * 8;
      this.pts[o] = at.x; this.pts[o + 1] = at.y; this.pts[o + 2] = at.z;
      this.pts[o + 3] = side.x; this.pts[o + 4] = side.y; this.pts[o + 5] = side.z;
      this.pts[o + 6] = intensity; this.pts[o + 7] = this.time;
      this.head = (this.head + 1) % this.max;
      this.count = Math.min(this.max, this.count + 1);
    }
    // rebuild vertices newest -> oldest; the newest point tracks the emitter exactly
    let alive = 0;
    for (let k = 0; k < this.count; k++) {
      const i = (this.head - 1 - k + this.max) % this.max;
      const o = i * 8;
      const age = (this.time - this.pts[o + 7]) / this.life;
      if (age >= 1) break;
      const px = k === 0 ? at.x : this.pts[o], py = k === 0 ? at.y : this.pts[o + 1], pz = k === 0 ? at.z : this.pts[o + 2];
      const w = this.width * (1 + age * 3);
      const v = k * 6;
      this.positions[v] = px - this.pts[o + 3] * w; this.positions[v + 1] = py - this.pts[o + 4] * w; this.positions[v + 2] = pz - this.pts[o + 5] * w;
      this.positions[v + 3] = px + this.pts[o + 3] * w; this.positions[v + 4] = py + this.pts[o + 4] * w; this.positions[v + 5] = pz + this.pts[o + 5] * w;
      const a = this.pts[o + 6] * (1 - age) * (k === 0 ? 0 : 1) * 0.55;
      this.alphas[k * 2] = a;
      this.alphas[k * 2 + 1] = a;
      alive++;
    }
    this.count = alive;
    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.posAttr.clearUpdateRanges();
    this.posAttr.addUpdateRange(0, alive * 6);
    this.alphaAttr.clearUpdateRanges();
    this.alphaAttr.addUpdateRange(0, alive * 2);
    this.mesh.geometry.setDrawRange(0, Math.max(0, alive - 1) * 6);
    this.mesh.visible = alive > 1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
