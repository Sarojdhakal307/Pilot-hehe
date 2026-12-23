import * as THREE from "three";

/** Flat polygon (x, z) pairs extruded into a thin slab lying in the XZ plane. */
function slab(points: Array<[number, number]>, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: true, bevelThickness: thickness * 0.4, bevelSize: 0.04, bevelSegments: 1 });
  g.rotateX(Math.PI / 2);
  g.translate(0, thickness / 2, 0);
  return g;
}

/**
 * Guard against zero-length normals (lathe poles, cone tips with zero-area triangles): normalising
 * zero in a lighting shader yields NaN pixels, which the HDR bloom would spread into a block.
 */
function repairNormals(g: THREE.BufferGeometry): void {
  const n = g.getAttribute("normal") as THREE.BufferAttribute | undefined;
  const pos = g.getAttribute("position") as THREE.BufferAttribute | undefined;
  if (!n || !pos) return;
  for (let i = 0; i < n.count; i++) {
    const x = n.getX(i), y = n.getY(i), z = n.getZ(i);
    const len = Math.hypot(x, y, z);
    if (len > 1e-4 && Number.isFinite(len)) continue;
    // point outward from the axis the vertex sits on, falling back to straight up
    const px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
    const l2 = Math.hypot(px, py, pz);
    if (l2 > 1e-4) n.setXYZ(i, px / l2, py / l2, pz / l2);
    else n.setXYZ(i, 0, 1, 0);
  }
  n.needsUpdate = true;
}

function mirrorX(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = g.clone();
  m.scale(-1, 1, 1);
  // scaling by -1 flips winding; restore it so faces stay front-facing
  const idx = m.getIndex();
  if (idx) {
    const a = idx.array as Uint16Array | Uint32Array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  } else {
    const pos = m.getAttribute("position") as THREE.BufferAttribute;
    const nrm = m.getAttribute("normal") as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 3) {
      for (const attr of [pos, nrm]) {
        if (!attr) continue;
        const x = attr.getX(i + 1), y = attr.getY(i + 1), z = attr.getZ(i + 1);
        attr.setXYZ(i + 1, attr.getX(i + 2), attr.getY(i + 2), attr.getZ(i + 2));
        attr.setXYZ(i + 2, x, y, z);
      }
    }
  }
  m.computeVertexNormals();
  return m;
}

const FLAME_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const FLAME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPower;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  // clamped: interpolation can dip just below 0 at the tip, and pow() of a negative is NaN
  float along = clamp(1.0 - vUv.y, 0.0, 1.0); // 1 at the nozzle, 0 at the tip
  float flick = 0.85 + 0.15 * sin(uTime * 60.0 + along * 20.0);
  float diamonds = 0.75 + 0.25 * sin(along * 38.0 - uTime * 25.0);
  float a = pow(along, 1.6) * uPower * flick;
  vec3 c = mix(uColorB, uColorA, pow(along, 3.0)) * diamonds;
  gl_FragColor = vec4(c * a * 2.2, a);
}
`;

/**
 * A code-built delta-wing fighter (~15 m long, nose toward -Z). Control surfaces, landing gear,
 * afterburner and navigation lights are animated from the flight model each frame.
 */
export class JetModel {
  readonly group = new THREE.Group();
  readonly wingtipL = new THREE.Vector3(-5.25, 0.05, 2.75);
  readonly wingtipR = new THREE.Vector3(5.25, 0.05, 2.75);
  readonly nozzle = new THREE.Vector3(0, 0, 7.9);
  private aileronL = new THREE.Group();
  private aileronR = new THREE.Group();
  private elevL = new THREE.Group();
  private elevR = new THREE.Group();
  private rudder = new THREE.Group();
  private gearNose = new THREE.Group();
  private gearL = new THREE.Group();
  private gearR = new THREE.Group();
  private flameOuter: THREE.Mesh;
  private flameInner: THREE.Mesh;
  private flameUniforms = { uTime: { value: 0 }, uPower: { value: 0 }, uColorA: { value: new THREE.Color(1.0, 0.85, 0.6) }, uColorB: { value: new THREE.Color(1.0, 0.35, 0.1) } };
  private innerUniforms = { uTime: this.flameUniforms.uTime, uPower: { value: 0 }, uColorA: { value: new THREE.Color(0.9, 0.95, 1.0) }, uColorB: { value: new THREE.Color(0.4, 0.55, 1.0) } };
  private nozzleGlow: THREE.MeshBasicMaterial;
  private navMats: THREE.MeshBasicMaterial[] = [];
  private disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private liveryMat: THREE.MeshStandardMaterial | null = null;

  constructor(livery = 0xc8102e) {
    const g = this.group;
    g.name = "jet";
    const metal = new THREE.MeshStandardMaterial({ color: 0x7d868f, metalness: 0.45, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2b2f34, metalness: 0.6, roughness: 0.45 });
    const crimson = new THREE.MeshStandardMaterial({ color: livery, metalness: 0.2, roughness: 0.5 });
    this.liveryMat = crimson;
    const blue = new THREE.MeshStandardMaterial({ color: 0x003893, metalness: 0.2, roughness: 0.5 });
    const glass = new THREE.MeshStandardMaterial({ color: 0x1a2a35, metalness: 0.9, roughness: 0.08, transparent: true, opacity: 0.85 });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
    this.nozzleGlow = new THREE.MeshBasicMaterial({ color: 0x331100 });
    this.disposables.push(metal, dark, crimson, blue, glass, tyre, this.nozzleGlow);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = g) => {
      repairNormals(geo);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      parent.add(m);
      return m;
    };

    // fuselage (lathe around Y, then nose turned to -Z)
    const prof = [[0, 7.9], [0.22, 7.2], [0.5, 6.0], [0.72, 4.6], [0.84, 3.0], [0.9, 1.0], [0.92, -2.0], [0.88, -5.2], [0.78, -6.9], [0.66, -7.4]]
      .map(([r, y]) => new THREE.Vector2(r, y));
    const fus = new THREE.LatheGeometry(prof, 20);
    fus.rotateX(-Math.PI / 2);
    fus.scale(1, 0.82, 1);
    add(fus, metal);
    // dark radome tip
    const nose = new THREE.ConeGeometry(0.23, 0.75, 16);
    nose.rotateX(-Math.PI / 2);
    nose.translate(0, 0, -7.55);
    add(nose, dark);
    // dorsal spine and intakes
    const spine = new THREE.BoxGeometry(0.7, 0.35, 7.5);
    spine.translate(0, 0.62, 1.4);
    add(spine, metal);
    for (const s of [-1, 1]) {
      const intake = new THREE.BoxGeometry(0.55, 0.75, 4.2);
      intake.translate(s * 0.95, -0.25, -0.2);
      add(intake, metal);
      const lip = new THREE.BoxGeometry(0.5, 0.65, 0.1);
      lip.translate(s * 0.95, -0.25, -2.32);
      add(lip, dark);
    }
    // canopy
    const can = new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    can.scale(0.52, 0.55, 1.75);
    can.translate(0, 0.52, -3.6);
    add(can, glass);
    // Nepal crimson/blue stripe along the fuselage
    for (const s of [-1, 1]) {
      const stripe = new THREE.BoxGeometry(0.03, 0.14, 6.5);
      stripe.translate(s * 0.86, 0.05, -1.2);
      add(stripe, crimson);
      const stripe2 = new THREE.BoxGeometry(0.03, 0.06, 6.5);
      stripe2.translate(s * 0.87, -0.06, -1.2);
      add(stripe2, blue);
    }

    // wings + static inboard flaps, ailerons on hinges
    const wingR = slab([[0.75, -2.2], [5.3, 2.35], [5.3, 3.0], [0.75, 3.0]], 0.12);
    add(wingR, metal);
    add(mirrorX(wingR), metal);
    const tipR = slab([[5.0, 2.0], [5.35, 2.35], [5.35, 3.0], [5.0, 3.0]], 0.14);
    add(tipR, crimson);
    add(mirrorX(tipR), crimson);
    const flapR = slab([[0.8, 0], [2.6, 0], [2.6, 0.5], [0.8, 0.5]], 0.08);
    flapR.translate(0, 0, 3.0);
    add(flapR, metal);
    add(mirrorX(flapR), metal);
    const ail = slab([[2.7, 0], [5.2, 0], [5.2, 0.55], [2.7, 0.55]], 0.08);
    this.aileronR.position.set(0, 0, 3.0);
    this.aileronL.position.set(0, 0, 3.0);
    add(ail, dark, this.aileronR);
    add(mirrorX(ail), dark, this.aileronL);
    g.add(this.aileronL, this.aileronR);

    // all-moving horizontal stabilisers
    const stab = slab([[0, -0.9], [2.5, 0.4], [2.5, 1.0], [0, 1.2]], 0.08);
    this.elevR.position.set(0.85, 0, 5.9);
    this.elevL.position.set(-0.85, 0, 5.9);
    add(stab, metal, this.elevR);
    add(mirrorX(stab), metal, this.elevL);
    g.add(this.elevL, this.elevR);

    // vertical tail in the YZ plane, crimson with a blue rudder (Nepal flag colours)
    const finShape = new THREE.Shape([new THREE.Vector2(3.6, 0.55), new THREE.Vector2(6.6, 3.4), new THREE.Vector2(7.2, 3.4), new THREE.Vector2(6.9, 0.55)]);
    const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: false });
    fin.rotateY(-Math.PI / 2); // shape x -> world z, shape y -> world y
    fin.translate(0.06, 0, 0);
    add(fin, crimson);
    const rudShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.55, 0), new THREE.Vector2(0.35, 2.4), new THREE.Vector2(0, 2.4)]);
    const rud = new THREE.ExtrudeGeometry(rudShape, { depth: 0.1, bevelEnabled: false });
    rud.rotateY(-Math.PI / 2);
    rud.translate(0.05, 0, 0);
    this.rudder.position.set(0, 0.85, 6.95);
    add(rud, blue, this.rudder);
    g.add(this.rudder);
    // small Nepal flag (double pennant) on both sides of the fin
    const flag = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.95, 0), new THREE.Vector2(0.38, 0.6), new THREE.Vector2(0.85, 0.6), new THREE.Vector2(0, 1.35)]);
    const flagGeo = new THREE.ShapeGeometry(flag);
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
    const flagBlue = new THREE.MeshBasicMaterial({ color: 0x003893, side: THREE.DoubleSide });
    this.disposables.push(white, flagBlue);
    for (const s of [-1, 1]) {
      const border = new THREE.Mesh(flagGeo, flagBlue);
      border.scale.setScalar(1.12);
      border.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
      border.position.set(s * 0.075, 1.25, s > 0 ? 5.65 : 4.65);
      const inner = new THREE.Mesh(flagGeo, white);
      inner.scale.setScalar(0.8);
      inner.rotation.copy(border.rotation);
      inner.position.set(s * 0.08, 1.38, s > 0 ? 5.55 : 4.75);
      g.add(border, inner);
    }
    this.disposables.push(flagGeo);

    // engine nozzle
    const noz = new THREE.CylinderGeometry(0.6, 0.66, 1.1, 18, 1, true);
    noz.rotateX(Math.PI / 2);
    noz.translate(0, 0, 7.35);
    const nozMat = new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.8, roughness: 0.35, side: THREE.DoubleSide });
    this.disposables.push(nozMat);
    add(noz, nozMat);
    const glow = new THREE.CircleGeometry(0.56, 18);
    glow.translate(0, 0, 7.2);
    add(glow, this.nozzleGlow); // circle faces +Z, i.e. toward a chase camera

    // afterburner plume: additive cones with a shader gradient
    const mkFlame = (len: number, r: number, uniforms: Record<string, THREE.IUniform>) => {
      const geo = new THREE.ConeGeometry(r, len, 16, 1, true);
      geo.rotateX(Math.PI / 2); // tip toward +Z (behind the jet)
      geo.translate(0, 0, 7.9 + len / 2);
      const mat = new THREE.ShaderMaterial({
        uniforms, vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      this.disposables.push(geo, mat);
      const m = new THREE.Mesh(geo, mat);
      m.frustumCulled = false;
      g.add(m);
      return m;
    };
    this.flameOuter = mkFlame(5.5, 0.55, this.flameUniforms);
    this.flameInner = mkFlame(2.4, 0.36, this.innerUniforms);

    // landing gear (struts pivot at the top so they can fold)
    const strutGeo = new THREE.CylinderGeometry(0.07, 0.07, 1.5, 8);
    strutGeo.translate(0, -0.75, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    wheelGeo.translate(0, -1.55, 0);
    this.disposables.push(strutGeo, wheelGeo);
    const leg = (grp: THREE.Group, x: number, y: number, z: number) => {
      grp.position.set(x, y, z);
      grp.add(new THREE.Mesh(strutGeo, dark), new THREE.Mesh(wheelGeo, tyre));
      g.add(grp);
    };
    leg(this.gearNose, 0, -0.45, -4.6);
    leg(this.gearL, -1.25, -0.4, 1.4);
    leg(this.gearR, 1.25, -0.4, 1.4);

    // navigation lights
    const lightGeo = new THREE.SphereGeometry(0.09, 8, 6);
    this.disposables.push(lightGeo);
    const nav = (color: number, x: number, y: number, z: number) => {
      const mat = new THREE.MeshBasicMaterial({ color });
      this.navMats.push(mat);
      this.disposables.push(mat);
      const m = new THREE.Mesh(lightGeo, mat);
      m.position.set(x, y, z);
      g.add(m);
    };
    nav(0xff2020, -5.36, 0.05, 2.7);
    nav(0x20ff40, 5.36, 0.05, 2.7);
    nav(0xffffff, 0, 3.45, 7.1);

    g.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  }

  update(s: { aileron: number; elevator: number; rudder: number }, gearT: number, throttle: number, afterburner: boolean, time: number, night: number): void {
    const a = s.aileron * 0.35;
    this.aileronR.rotation.x = a;
    this.aileronL.rotation.x = -a;
    const e = -s.elevator * 0.3;
    this.elevL.rotation.x = e + a * 0.4;
    this.elevR.rotation.x = e - a * 0.4;
    this.rudder.rotation.y = -s.rudder * 0.35;

    // gear: nose folds forward, mains fold inward
    const up = 1 - gearT;
    const vis = gearT > 0.02;
    this.gearNose.visible = this.gearL.visible = this.gearR.visible = vis;
    this.gearNose.rotation.x = -up * 1.6;
    this.gearL.rotation.z = -up * 1.6;
    this.gearR.rotation.z = up * 1.6;

    this.flameUniforms.uTime.value = time;
    const power = afterburner ? 1 : 0;
    this.flameUniforms.uPower.value += (power - this.flameUniforms.uPower.value) * 0.15;
    this.innerUniforms.uPower.value = Math.max(this.flameUniforms.uPower.value, throttle > 0.6 ? (throttle - 0.6) * 0.8 : 0);
    const p = this.flameUniforms.uPower.value;
    this.flameOuter.visible = p > 0.02;
    this.flameOuter.scale.set(1, 1, 0.6 + 0.4 * p + Math.sin(time * 47) * 0.04);
    this.flameInner.visible = this.innerUniforms.uPower.value > 0.02;
    // engine heat glow follows throttle
    const heat = 0.15 + throttle * 0.6 + p * 0.6;
    this.nozzleGlow.color.setRGB(heat * 1.6, heat * 0.55, heat * 0.18);
    // strobes are brighter at night
    const blink = Math.sin(time * 6) > 0.85 ? 3 : 1;
    const k = 1 + night * 2;
    this.navMats[0].color.setRGB(k, 0.1, 0.1);
    this.navMats[1].color.setRGB(0.1, k, 0.2);
    this.navMats[2].color.setScalar(blink * (0.6 + night));
  }

  /** Repaints the livery (the shared jet takes its owner's colour). */
  setLivery(color: number): void {
    this.liveryMat?.color.setHex(color);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}
