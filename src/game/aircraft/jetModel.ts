import * as THREE from "three";
import { AIRCRAFT, SKINS, type AircraftId, type AircraftShape, type SkinDef, type SkinId } from "./catalog";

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
 * Paint: a MeshStandardMaterial whose albedo comes from a pattern evaluated in model space (no UVs
 * needed on code-built geometry): solid, countershaded two-tone, camouflage, splinter, tiger stripes
 * or digital, with panel lines and light weathering on top.
 */
function paintMaterial(skin: SkinDef): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: skin.metalness, roughness: skin.roughness });
  const uniforms = {
    uPattern: { value: skin.pattern as number },
    uC1: { value: new THREE.Color(skin.colors[0]) },
    uC2: { value: new THREE.Color(skin.colors[1]) },
    uC3: { value: new THREE.Color(skin.colors[2]) },
  };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vPaintPos;\nvarying vec3 vPaintN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaintPos = position;\nvPaintN = normal;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vPaintPos;
varying vec3 vPaintN;
uniform float uPattern;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
float pHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pHash(i), pHash(i + vec3(1,0,0)), f.x), mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), f.x), mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float pLine(float v) {
  float w = fwidth(v);
  float d = abs(fract(v) - 0.5);
  return (1.0 - smoothstep(w * 0.5, w * 1.5, 0.5 - d)) * (1.0 - smoothstep(0.04, 0.16, w));
}
vec3 paint(vec3 P, vec3 N) {
  vec3 col = uC1;
  float under = smoothstep(0.2, -0.35, N.y);
  if (uPattern < 0.5) {
    col = uC1;
  } else if (uPattern < 1.5) {
    col = mix(uC1, uC2, under);
  } else if (uPattern < 2.5) {
    float n = pNoise(P * 0.34) * 0.65 + pNoise(P * 0.95 + 7.0) * 0.35;
    col = n < 0.43 ? uC2 : (n > 0.6 ? uC3 : uC1);
  } else if (uPattern < 3.5) {
    float a = floor(dot(P.xz, vec2(0.8, 0.6)) * 0.42 + P.y * 0.3);
    float b = floor(dot(P.xz, vec2(-0.55, 0.83)) * 0.5);
    float h = pHash(vec3(a, b, 3.0));
    col = h < 0.34 ? uC1 : (h < 0.68 ? uC2 : uC3);
    col = mix(col, uC1, under * 0.6);
  } else if (uPattern < 4.5) {
    float s = sin(P.z * 2.3 + pNoise(P * 0.8) * 5.0 + abs(P.x) * 0.9);
    col = s > 0.55 ? uC2 : uC1;
    col = mix(col, uC3, under);
  } else {
    vec3 Q = floor(P * 2.4) / 2.4;
    float n = pNoise(Q * 0.45) * 0.75 + pHash(Q * 3.1) * 0.25;
    col = n < 0.42 ? uC2 : (n > 0.62 ? uC3 : uC1);
  }
  // panel lines and a little weathering
  float lines = max(pLine(P.z * 0.52), pLine(P.x * 0.47 + 0.25));
  col *= 1.0 - 0.28 * lines;
  col *= 0.93 + 0.14 * pNoise(P * 1.6);
  return col;
}`)
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= paint(vPaintPos, normalize(vPaintN));");
  };
  mat.customProgramCacheKey = () => "jet-paint";
  return mat;
}

export interface JetLook {
  aircraft?: AircraftId;
  /** A player paint scheme, or a custom one (the hostile force). */
  skin?: SkinId | SkinDef;
  /** Accent colour: wingtips, spine stripe and fin band (the player's colour). */
  accent?: number;
  /** National markings on the fin (not on the hostile force). */
  flag?: boolean;
}

/**
 * A code-built jet (nose toward -Z), shaped by its aircraft type and painted by its skin. Control
 * surfaces, landing gear, afterburner and navigation lights are animated from the flight model.
 */
export class JetModel {
  readonly group = new THREE.Group();
  readonly wingtipL = new THREE.Vector3();
  readonly wingtipR = new THREE.Vector3();
  readonly nozzle = new THREE.Vector3();
  readonly aircraft: AircraftId;
  readonly skinKey: string;
  private aileronL = new THREE.Group();
  private aileronR = new THREE.Group();
  private elevL = new THREE.Group();
  private elevR = new THREE.Group();
  private rudders: THREE.Group[] = [];
  private gearNose = new THREE.Group();
  private gearL = new THREE.Group();
  private gearR = new THREE.Group();
  private flames: Array<{ outer: THREE.Mesh; inner: THREE.Mesh }> = [];
  private flameUniforms = { uTime: { value: 0 }, uPower: { value: 0 }, uColorA: { value: new THREE.Color(1.0, 0.85, 0.6) }, uColorB: { value: new THREE.Color(1.0, 0.35, 0.1) } };
  private innerUniforms = { uTime: this.flameUniforms.uTime, uPower: { value: 0 }, uColorA: { value: new THREE.Color(0.9, 0.95, 1.0) }, uColorB: { value: new THREE.Color(0.4, 0.55, 1.0) } };
  private nozzleGlow: THREE.MeshBasicMaterial;
  private navMats: THREE.MeshBasicMaterial[] = [];
  private disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  private accentMat: THREE.MeshStandardMaterial;

  constructor(look: JetLook | number = {}) {
    const o: JetLook = typeof look === "number" ? { accent: look } : look;
    this.aircraft = o.aircraft ?? "fighter";
    const skin: SkinDef = typeof o.skin === "object" ? o.skin : SKINS[o.skin ?? "himal"];
    this.skinKey = typeof o.skin === "object" ? `custom:${skin.colors.join(",")}` : skin.id;
    const def = AIRCRAFT[this.aircraft], S: AircraftShape = def.shape;
    const g = this.group;
    g.name = "jet";

    const paint = paintMaterial(skin);
    const dark = new THREE.MeshStandardMaterial({ color: 0x24282d, metalness: 0.55, roughness: 0.45 });
    this.accentMat = new THREE.MeshStandardMaterial({ color: o.accent ?? 0xc8102e, metalness: 0.25, roughness: 0.4 });
    const blue = new THREE.MeshStandardMaterial({ color: 0x003893, metalness: 0.2, roughness: 0.45 });
    const glass = new THREE.MeshStandardMaterial({
      color: this.aircraft === "stealth" ? 0x3a2a08 : 0x101c26, metalness: 0.95, roughness: 0.04, transparent: true, opacity: 0.9,
    });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.9 });
    const store = new THREE.MeshStandardMaterial({ color: 0xe6e6e2, metalness: 0.3, roughness: 0.4 });
    this.nozzleGlow = new THREE.MeshBasicMaterial({ color: 0x220800 });
    this.disposables.push(paint, dark, this.accentMat, blue, glass, tyre, store, this.nozzleGlow);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = g) => {
      repairNormals(geo);
      this.disposables.push(geo);
      const m = new THREE.Mesh(geo, mat);
      parent.add(m);
      return m;
    };
    const both = (geo: THREE.BufferGeometry, mat: THREE.Material, parentR: THREE.Object3D = g, parentL: THREE.Object3D = g) => {
      add(geo, mat, parentR);
      add(mirrorX(geo), mat, parentL);
    };

    // fuselage (lathe around Y, then nose turned to -Z); few facets give the stealth its chines
    const prof = S.body.map(([r, y]) => new THREE.Vector2(r, y));
    let fus: THREE.BufferGeometry = new THREE.LatheGeometry(prof, S.facets, S.facets <= 8 ? Math.PI / S.facets : 0);
    fus.rotateX(-Math.PI / 2);
    fus.scale(1, S.squash, 1);
    if (S.facets <= 8) {
      // flat facets: split the vertices so every face keeps its own normal
      fus = fus.toNonIndexed();
      fus.computeVertexNormals();
    }
    add(fus, paint);
    const noseZ = S.body[S.body.length - 1][1];
    const tipR = S.body[S.body.length - 1][0];
    const nose = new THREE.ConeGeometry(tipR * 0.42, 0.75, S.facets <= 8 ? S.facets : 16);
    nose.rotateX(-Math.PI / 2);
    nose.scale(1, S.squash, 1);
    nose.translate(0, 0, -noseZ - 0.3);
    add(nose, dark);

    // dorsal spine with an accent stripe, intakes
    const maxR = Math.max(...S.body.map(([r]) => r));
    const spine = new THREE.BoxGeometry(maxR * 0.7, 0.32, Math.abs(noseZ) * 0.95);
    spine.translate(0, maxR * S.squash * 0.72, 1.0);
    add(spine, paint);
    const stripe = new THREE.BoxGeometry(0.16, 0.02, Math.abs(noseZ) * 0.8);
    stripe.translate(0, maxR * S.squash * 0.72 + 0.17, 0.6);
    add(stripe, this.accentMat);
    {
      const I = S.intake;
      const intake = new THREE.BoxGeometry(I.w, I.h, I.len);
      if (this.aircraft === "stealth") { intake.rotateZ(0.35); }
      intake.translate(I.x, I.y, I.z);
      both(intake, paint);
      const lip = new THREE.BoxGeometry(I.w * 0.9, I.h * 0.88, 0.1);
      if (this.aircraft === "stealth") lip.rotateZ(0.35);
      lip.translate(I.x, I.y, I.z - I.len / 2 - 0.05);
      both(lip, dark);
    }

    // canopy
    const can = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    can.scale(0.5, 0.55, S.canopyLen);
    can.translate(0, maxR * S.squash * 0.6, S.canopyZ);
    add(can, glass);
    const frame = new THREE.TorusGeometry(0.5, 0.035, 6, 16, Math.PI);
    frame.scale(1, 1.1, 1);
    frame.translate(0, maxR * S.squash * 0.6, S.canopyZ + S.canopyLen * 0.25);
    add(frame, dark);

    // wings, with ailerons hinged along the trailing edge
    const W = S.wing;
    const tip = W.reduce((a, b) => (b[0] > a[0] ? b : a));
    const rootTE = Math.max(...W.map((p) => p[1]));
    const tipX = tip[0];
    const wing = slab(W, 0.12);
    wing.translate(0, S.wingY, 0);
    both(wing, paint);
    const wtip = slab([[tipX - 0.3, tip[1] - 0.3], [tipX + 0.02, tip[1] - 0.3], [tipX + 0.02, tip[1] + 0.6], [tipX - 0.3, tip[1] + 0.6]], 0.14);
    wtip.translate(0, S.wingY, 0);
    both(wtip, this.accentMat);
    const ailX0 = W[0][0] + (tipX - W[0][0]) * 0.45;
    const ail = slab([[ailX0, 0], [tipX - 0.15, 0], [tipX - 0.15, 0.5], [ailX0, 0.5]], 0.08);
    ail.translate(0, S.wingY, 0);
    const aileronZ = this.aircraft === "light" ? tip[1] + 0.4 : rootTE - 0.05;
    this.aileronR.position.set(0, 0, aileronZ);
    this.aileronL.position.set(0, 0, aileronZ);
    both(ail, paint, this.aileronR, this.aileronL);
    g.add(this.aileronL, this.aileronR);

    // underwing missiles (and wingtip rails on the light fighter)
    const missile = (x: number, y: number, z: number) => {
      const body = new THREE.CylinderGeometry(0.1, 0.1, 3, 8).rotateX(Math.PI / 2).translate(x, y, z);
      const nose = new THREE.ConeGeometry(0.1, 0.35, 8).rotateX(-Math.PI / 2).translate(x, y, z - 1.67);
      const fins = new THREE.BoxGeometry(0.5, 0.03, 0.3).translate(x, y, z + 1.3);
      const fins2 = new THREE.BoxGeometry(0.03, 0.5, 0.3).translate(x, y, z + 1.3);
      both(body, store); both(nose, dark); both(fins, store); both(fins2, store);
    };
    if (S.rails) missile(tipX + 0.12, S.wingY, tip[1] + 0.1);
    const mx = W[0][0] + (tipX - W[0][0]) * 0.55;
    if (this.aircraft !== "stealth") missile(mx, S.wingY - 0.35, (W[0][1] + rootTE) / 2 + 0.6);

    // horizontal stabilisers (all-moving) and canards
    if (S.stab) {
      const stab = slab(S.stab, 0.08);
      this.elevR.position.set(S.stabAt[0], S.stabAt[1], S.stabAt[2]);
      this.elevL.position.set(-S.stabAt[0], S.stabAt[1], S.stabAt[2]);
      both(stab, paint, this.elevR, this.elevL);
      g.add(this.elevL, this.elevR);
    }
    if (S.canard) {
      const c = slab(S.canard, 0.06);
      c.translate(S.canardAt[0], S.canardAt[1], S.canardAt[2]);
      both(c, paint);
    }

    // vertical tail(s): fin in the YZ plane, canted outward for twin tails, rudder on the trailing edge
    const finShape = new THREE.Shape(S.fin.map(([z, y]) => new THREE.Vector2(z, y)));
    const finTop = Math.max(...S.fin.map((p) => p[1]));
    const finTE = Math.max(...S.fin.map((p) => p[0]));
    for (let i = 0; i < S.fins; i++) {
      const side = S.fins === 1 ? 0 : i === 0 ? 1 : -1;
      const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: false });
      fin.rotateY(-Math.PI / 2); // shape x -> world z, shape y -> world y
      fin.translate(0.06, 0, 0);
      fin.rotateZ(-side * S.finCant);
      fin.translate(side * S.finX, 0, 0);
      add(fin, paint);
      // accent band near the top of the fin
      const band = new THREE.Shape([new THREE.Vector2(S.fin[1][0], finTop - 0.45), new THREE.Vector2(S.fin[2][0], finTop - 0.45), new THREE.Vector2(S.fin[2][0], finTop), new THREE.Vector2(S.fin[1][0], finTop)]);
      const bandGeo = new THREE.ExtrudeGeometry(band, { depth: 0.14, bevelEnabled: false });
      bandGeo.rotateY(-Math.PI / 2);
      bandGeo.translate(0.07, 0, 0);
      bandGeo.rotateZ(-side * S.finCant);
      bandGeo.translate(side * S.finX, 0, 0);
      add(bandGeo, this.accentMat);
      const rudShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.5, 0), new THREE.Vector2(0.32, finTop * 0.68), new THREE.Vector2(0, finTop * 0.68)]);
      const rud = new THREE.ExtrudeGeometry(rudShape, { depth: 0.1, bevelEnabled: false });
      rud.rotateY(-Math.PI / 2);
      rud.translate(0.05, 0, 0);
      const rg = new THREE.Group();
      rg.position.set(side * (S.finX + Math.sin(S.finCant) * finTop * 0.2), 0.7, finTE - 0.3);
      rg.rotation.z = -side * S.finCant;
      add(rud, skin.id === "nepal" ? blue : paint, rg);
      this.rudders.push(rg);
      g.add(rg);
    }
    if (o.flag !== false) {
      // small Nepal flag (double pennant) on the fin(s)
      const flag = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.95, 0), new THREE.Vector2(0.38, 0.6), new THREE.Vector2(0.85, 0.6), new THREE.Vector2(0, 1.35)]);
      const flagGeo = new THREE.ShapeGeometry(flag);
      const red = new THREE.MeshBasicMaterial({ color: 0xc8102e, side: THREE.DoubleSide });
      const flagBlue = new THREE.MeshBasicMaterial({ color: 0x003893, side: THREE.DoubleSide });
      this.disposables.push(flagGeo, red, flagBlue);
      const zMid = (S.fin[0][0] + finTE) / 2 + 0.3;
      const outs = S.fins === 1 ? [[-1, 0], [1, 0]] : [[1, 1], [-1, -1]];
      for (const [s, which] of outs) {
        const fx = which * S.finX;
        const cant = -which * S.finCant;
        const holder = new THREE.Group();
        holder.position.set(fx, 0, 0);
        holder.rotation.z = cant;
        const border = new THREE.Mesh(flagGeo, flagBlue);
        border.scale.setScalar(0.85);
        border.rotation.y = s > 0 ? -Math.PI / 2 : Math.PI / 2;
        border.position.set(s * 0.085, 1.0, s > 0 ? zMid + 0.45 : zMid - 0.35);
        const inner = new THREE.Mesh(flagGeo, red);
        inner.scale.setScalar(0.65);
        inner.rotation.copy(border.rotation);
        inner.position.set(s * 0.09, 1.1, s > 0 ? zMid + 0.37 : zMid - 0.27);
        holder.add(border, inner);
        g.add(holder);
      }
    }

    // engine nozzle(s): a dark recessed throat glowing with heat, and an afterburner plume each
    const nozMat = new THREE.MeshStandardMaterial({ color: 0x3a3c40, metalness: 0.85, roughness: 0.3, side: THREE.DoubleSide });
    this.disposables.push(nozMat);
    const nx = S.nozzles === 1 ? [0] : [-S.nozzleX, S.nozzleX];
    const mkFlame = (x: number, len: number, r: number, uniforms: Record<string, THREE.IUniform>) => {
      const geo = new THREE.ConeGeometry(r, len, 16, 1, true);
      geo.rotateX(Math.PI / 2); // tip toward +Z (behind the jet)
      geo.translate(x, 0, S.nozzleZ + 0.55 + len / 2);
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
    for (const x of nx) {
      const noz = new THREE.CylinderGeometry(S.nozzleR * 0.92, S.nozzleR, 1.1, S.facets <= 8 ? 8 : 18, 1, true);
      noz.rotateX(Math.PI / 2);
      noz.translate(x, 0, S.nozzleZ);
      add(noz, nozMat);
      const throat = new THREE.CircleGeometry(S.nozzleR * 0.66, 18);
      throat.translate(x, 0, S.nozzleZ - 0.25);
      add(throat, this.nozzleGlow); // faces +Z, toward a chase camera, set back inside the can
      this.flames.push({
        outer: mkFlame(x, 5.5 * (S.nozzleR / 0.62), S.nozzleR * 0.85, this.flameUniforms),
        inner: mkFlame(x, 2.4 * (S.nozzleR / 0.62), S.nozzleR * 0.55, this.innerUniforms),
      });
    }
    this.nozzle.set(0, 0, S.nozzleZ + 0.6);

    // landing gear (struts pivot at the top so they can fold)
    const gh = def.spec.gearHeight;
    const strutLen = Math.max(0.6, gh - 0.8);
    const strutGeo = new THREE.CylinderGeometry(0.07, 0.07, strutLen, 8);
    strutGeo.translate(0, -strutLen / 2, 0);
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    wheelGeo.translate(0, -strutLen - 0.05, 0);
    this.disposables.push(strutGeo, wheelGeo);
    const leg = (grp: THREE.Group, x: number, y: number, z: number) => {
      grp.position.set(x, y, z);
      grp.add(new THREE.Mesh(strutGeo, dark), new THREE.Mesh(wheelGeo, tyre));
      g.add(grp);
    };
    const gy = -(gh - strutLen - 0.39);
    leg(this.gearNose, 0, gy, S.canopyZ - 1.0);
    leg(this.gearL, -maxR * 1.35, gy, 1.4);
    leg(this.gearR, maxR * 1.35, gy, 1.4);

    // navigation lights
    this.wingtipR.set(tipX, S.wingY + 0.05, tip[1] + 0.35);
    this.wingtipL.set(-tipX, S.wingY + 0.05, tip[1] + 0.35);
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
    nav(0xff2020, -tipX - 0.08, S.wingY + 0.05, tip[1] + 0.3);
    nav(0x20ff40, tipX + 0.08, S.wingY + 0.05, tip[1] + 0.3);
    nav(0xffffff, 0, finTop + 0.05, finTE - 0.1);

    g.traverse((m) => { m.castShadow = false; m.receiveShadow = false; });
  }

  update(s: { aileron: number; elevator: number; rudder: number }, gearT: number, throttle: number, afterburner: boolean, time: number, night: number): void {
    const a = s.aileron * 0.35;
    this.aileronR.rotation.x = a;
    this.aileronL.rotation.x = -a;
    const e = -s.elevator * 0.3;
    this.elevL.rotation.x = e + a * 0.4;
    this.elevR.rotation.x = e - a * 0.4;
    for (const r of this.rudders) r.rotation.y = -s.rudder * 0.35;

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
    for (const f of this.flames) {
      f.outer.visible = p > 0.02;
      f.outer.scale.set(1, 1, 0.6 + 0.4 * p + Math.sin(time * 47) * 0.04);
      f.inner.visible = this.innerUniforms.uPower.value > 0.02;
    }
    // engine heat: a dull red glow at cruise, white-orange in afterburner
    const heat = 0.03 + throttle * throttle * 0.14 + p * 0.95;
    this.nozzleGlow.color.setRGB(heat * 1.6, heat * 0.45, heat * 0.12);
    // strobes are brighter at night
    const blink = Math.sin(time * 6) > 0.85 ? 3 : 1;
    const k = 1 + night * 2;
    this.navMats[0].color.setRGB(k, 0.1, 0.1);
    this.navMats[1].color.setRGB(0.1, k, 0.2);
    this.navMats[2].color.setScalar(blink * (0.6 + night));
  }

  /** Repaints the accent colour (the shared jet takes its owner's colour). */
  setLivery(color: number): void {
    this.accentMat.color.setHex(color);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.group.clear();
  }
}
