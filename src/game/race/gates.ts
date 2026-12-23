import * as THREE from "three";
import { gateIndexFor, type BuiltCourse } from "./courses";

const BEAM_VERT = /* glsl */ `
varying float vH;
void main() { vH = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const BEAM_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vH;
void main() { gl_FragColor = vec4(uColor * 1.6, (1.0 - vH) * uOpacity); }
`;

const C_NEXT = new THREE.Color(1.6, 1.25, 0.25); // HDR: blooms
const C_AFTER = new THREE.Color(0.55, 0.75, 1.1);
const C_LATER = new THREE.Color(0.35, 0.45, 0.6);
const C_FINISH = new THREE.Color(1.6, 1.6, 1.6);
const C_DONE = new THREE.Color(0.18, 0.5, 0.25);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1), _n = new THREE.Vector3();

/**
 * Race gates: one instanced draw for every ring, coloured by race progress (next gate bright gold,
 * the one after blue, finish white), plus a light beam over the next gate so it can be found from
 * far away. The rings pulse gently so they read against snow.
 */
export class Gates {
  readonly group = new THREE.Group();
  private rings: THREE.InstancedMesh;
  private ringGeo: THREE.TorusGeometry;
  private ringMat: THREE.MeshBasicMaterial;
  private beam: THREE.Mesh;
  private beamGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true).translate(0, 0.5, 0);
  private beamMat: THREE.ShaderMaterial;
  private course: BuiltCourse | null = null;
  private lastK = -1;

  constructor() {
    this.ringGeo = new THREE.TorusGeometry(1, 0.05, 10, 48);
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.rings = new THREE.InstancedMesh(this.ringGeo, this.ringMat, 16);
    this.rings.count = 0;
    this.rings.frustumCulled = false;
    this.rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(16 * 3), 3);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(1, 0.8, 0.2) }, uOpacity: { value: 0.45 } },
      vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    this.beam = new THREE.Mesh(this.beamGeo, this.beamMat);
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 3;
    this.group.add(this.rings, this.beam);
    this.group.visible = false;
  }

  setCourse(course: BuiltCourse | null): void {
    this.course = course;
    this.lastK = -1;
    this.group.visible = !!course;
    if (!course) return;
    const n = Math.min(course.gates.length, 16);
    this.rings.count = n;
    for (let i = 0; i < n; i++) {
      const g = course.gates[i];
      // torus lies in its local XY plane (normal +Z): turn +Z onto the gate normal
      _q.setFromUnitVectors(_z, _n.set(g.nx, 0, g.nz));
      _s.setScalar(g.radius);
      _m.compose(_p.set(g.x, g.y, g.z), _q, _s);
      this.rings.setMatrixAt(i, _m);
    }
    this.rings.instanceMatrix.needsUpdate = true;
  }

  /** k: the racer's next gate step (course.total when finished). */
  update(k: number, camPos: THREE.Vector3, time: number): void {
    const c = this.course;
    if (!c) return;
    const n = this.rings.count;
    if (k !== this.lastK) {
      this.lastK = k;
      const finished = k >= c.total;
      const next = finished ? -1 : gateIndexFor(c, k);
      const after = k + 1 < c.total ? gateIndexFor(c, k + 1) : -1;
      for (let i = 0; i < n; i++) {
        let col = C_LATER;
        if (i === next) col = k === c.total - 1 ? C_FINISH : C_NEXT;
        else if (i === after) col = C_AFTER;
        else if (finished || (!c.def.loop && i < next)) col = C_DONE;
        this.rings.setColorAt(i, col);
      }
      this.rings.instanceColor!.needsUpdate = true;
      this.beam.visible = !finished;
      if (!finished) {
        const g = c.gates[next];
        this.beam.position.set(g.x, g.y + g.radius, g.z);
        (this.beamMat.uniforms.uColor.value as THREE.Color).set(k === c.total - 1 ? 0xffffff : 0xffcc33);
      }
    }
    if (this.beam.visible) {
      const d = camPos.distanceTo(this.beam.position);
      const w = Math.max(12, d * 0.003);
      this.beam.scale.set(w, 2500 + d * 0.02, w);
      this.beamMat.uniforms.uOpacity.value = (d < 600 ? d / 600 : 1) * (0.38 + 0.1 * Math.sin(time * 4));
    }
    // gentle pulse on every ring keeps the course readable against bright snow
    this.ringMat.color.setScalar(0.9 + 0.1 * Math.sin(time * 5));
  }

  dispose(): void {
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.beamGeo.dispose();
    this.beamMat.dispose();
    this.rings.dispose();
    this.group.clear();
  }
}
