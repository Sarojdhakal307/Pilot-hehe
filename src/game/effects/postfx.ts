import * as THREE from "three";
import type { GradeId } from "../types";

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  // 4-tap box downsample + soft threshold
  vec3 c = texture2D(tScene, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tScene, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tScene, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tScene, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  // a single NaN/Inf texel would be smeared into a black block by the separable blur
  if (!(c.r == c.r && c.g == c.g && c.b == c.b)) c = vec3(0.0);
  c = clamp(c, 0.0, 64.0);
  float l = max(c.r, max(c.g, c.b));
  float k = smoothstep(0.9, 2.2, l);
  gl_FragColor = vec4(c * k, 1.0);
}
`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tInput, vUv).rgb * 0.227;
  c += (texture2D(tInput, vUv + uDir * 1.385).rgb + texture2D(tInput, vUv - uDir * 1.385).rgb) * 0.316;
  c += (texture2D(tInput, vUv + uDir * 3.231).rgb + texture2D(tInput, vUv - uDir * 3.231).rgb) * 0.070;
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * Crepuscular rays: march from each pixel toward the sun through the scene, gathering only very
 * bright texels (sky near the sun). Ridges and clouds between leave dark gaps, which become shafts.
 */
const RAYS_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uSun;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec2 delta = (vUv - uSun) / 30.0 * 0.92;
  vec2 uv = vUv;
  float illum = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 30; i++) {
    uv -= delta;
    vec3 s = clamp(texture2D(tScene, uv).rgb, 0.0, 16.0);
    float l = max(s.r, max(s.g, s.b));
    acc += s * smoothstep(2.0, 6.0, l) * illum; // the sun disc and its core only, not lit surfaces
    illum *= 0.935;
  }
  acc /= 30.0;
  float r = length((vUv - uSun) * vec2(uAspect, 1.0));
  gl_FragColor = vec4(acc * (1.0 - smoothstep(0.05, 0.7, r)), 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform float uRays;
uniform float uBloom;
uniform float uExposure;
uniform float uBlur;
uniform float uTime;
uniform float uAspect;
uniform vec4 uHazeSeg;   // exhaust axis on screen: nozzle uv (xy) to plume end uv (zw)
uniform vec2 uHaze;      // x = strength, y = plume radius at the nozzle (uv, y units)
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uSat;
uniform float uContrast;
uniform float uVignette;
varying vec2 vUv;

// heat shimmer: refracts the scene inside a cone that widens down the exhaust and fades out
vec2 hazeOffset(vec2 uv) {
  if (uHaze.x < 0.001) return vec2(0.0);
  vec2 a = uHazeSeg.xy * vec2(uAspect, 1.0), b = uHazeSeg.zw * vec2(uAspect, 1.0), p = uv * vec2(uAspect, 1.0);
  vec2 ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
  float d = length(p - (a + ab * t));
  float r = uHaze.y * (0.8 + t * 2.2);
  float m = (1.0 - smoothstep(0.0, r, d)) * (1.0 - t) * smoothstep(0.0, 0.06, t);
  if (m <= 0.0) return vec2(0.0);
  vec2 w = vec2(sin(uv.y * 310.0 + uTime * 33.0 + t * 24.0) + sin(uv.x * 170.0 - uTime * 21.0),
                cos(uv.x * 290.0 - uTime * 39.0 + t * 17.0) + cos(uv.y * 150.0 + uTime * 27.0));
  return w * m * uHaze.x * 0.0018;
}

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  color *= uExposure / 0.6;
  color = IN * color;
  color = RRTAndODTFit(color);
  return clamp(OUT * color, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, step(0.0031308, c));
}

void main() {
  vec2 uv = vUv + hazeOffset(vUv);
  vec3 c = texture2D(tScene, uv).rgb;
  if (uBlur > 0.001) {
    // radial speed blur, stronger toward the edges and none at the centre where you aim
    vec2 d = (vUv - 0.5) * uBlur * 0.06 * length(vUv - 0.5) * 2.0;
    for (int i = 1; i < 6; i++) c += texture2D(tScene, uv - d * float(i)).rgb;
    c /= 6.0;
  }
  c += texture2D(tBloom, vUv).rgb * uBloom;
  if (uRays > 0.001) c += texture2D(tRays, vUv).rgb * uRays;
  c = aces(c);
  // grade (preset): lift/gain tint, saturation, an S-curve for contrast and a soft lens vignette
  c = c * uGain + uLift * (1.0 - c);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(luma), c, uSat), 0.0);
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), uContrast);
  vec2 vq = vUv - 0.5;
  c *= 1.0 - uVignette * pow(dot(vq, vq) * 2.2, 1.6);
  c = toSRGB(c);
  // tiny dither against banding in the sky
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * Photo mode only: depth of field and motion blur in one gather pass, from a depth texture.
 * Each tap is offset over a disc (the circle of confusion) and along the pixel's motion over the
 * shutter time. Motion comes from depth: the world position is rebuilt and moved by how the camera
 * (or, for pixels on the jet, the jet) moved while the shutter was open, then projected again.
 */
const PHOTO_FRAG = /* glsl */ `
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform mat4 uView;
uniform mat4 uInvView;
uniform vec3 uShift;     // world displacement of the background over the shutter (camera motion, reversed)
uniform vec3 uJetShift;  // world displacement of pixels on the jet
uniform float uJetDist;  // distance to the jet (m): nearer than this plus a margin counts as the jet
uniform float uFocus;    // focus distance (m)
uniform float uAperture; // 0..1
uniform float uMaxCoc;   // largest blur radius, in uv units of screen height
uniform float uAspect;
uniform float uNear;
uniform float uFar;
varying vec2 vUv;

float viewDist(vec2 uv) {
  float d = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - d * (uFar - uNear));
}
float coc(float z) {
  return clamp(abs(z - uFocus) / max(z, 1.0) * uAperture * 1.6, 0.0, 1.0) * uMaxCoc;
}

void main() {
  float z = viewDist(vUv);
  bool jet = z < uJetDist + 14.0;
  // motion over the shutter, on screen
  vec4 ndc = vec4(vUv * 2.0 - 1.0, texture2D(tDepth, vUv).x * 2.0 - 1.0, 1.0);
  vec4 vp = uInvProj * ndc; vp /= vp.w;
  vec4 wp = uInvView * vp;
  wp.xyz += jet ? uJetShift : uShift;
  vec4 cp = uProj * uView * vec4(wp.xyz, 1.0);
  vec2 prev = cp.w > 0.0 ? cp.xy / cp.w * 0.5 + 0.5 : vUv;
  vec2 mv = prev - vUv;
  float ml = length(mv);
  if (ml > 0.12) mv *= 0.12 / ml;
  float c0 = coc(z);
  vec3 acc = texture2D(tColor, vUv).rgb;
  float wsum = 1.0;
  const int N = 32;
  for (int i = 1; i < N; i++) {
    float fi = float(i);
    float r = sqrt(fi / float(N)) * c0;
    float a = fi * 2.39996;
    vec2 off = vec2(cos(a) * r / uAspect, sin(a) * r) + mv * (fi / float(N) - 0.5);
    vec2 uv = clamp(vUv + off, vec2(0.001), vec2(0.999));
    float zs = viewDist(uv);
    bool js = zs < uJetDist + 14.0;
    // a sharp sample may only spread as far as its own blur reaches; the jet never smears into the background
    float w = clamp((coc(zs) - r) / max(uMaxCoc * 0.08, 1e-4) + 1.0, 0.0, 1.0);
    if (js != jet && ml > 1e-4) w *= js ? 0.0 : 0.35;
    if (zs < z - 1.0) w = max(w, clamp(coc(zs) / max(r, 1e-4), 0.0, 1.0));
    acc += texture2D(tColor, uv).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}
`;

/** Photo mode values for the post chain (world units; set by the engine each frame). */
export interface PhotoPass {
  aperture: number;
  focus: number;
  jetDist: number;
  shift: THREE.Vector3;
  jetShift: THREE.Vector3;
  /** Exposure multiplier and extra vignette, applied in the composite. */
  exposure: number;
  vignette: number;
}

interface Grade { lift: [number, number, number]; gain: [number, number, number]; sat: number; contrast: number; vignette: number }
/** Colour grades applied after ACES. "natural" is the plain photographic look. */
export const GRADES: Record<GradeId, Grade> = {
  natural: { lift: [0, 0, 0], gain: [1, 1, 1], sat: 1.14, contrast: 0.22, vignette: 0.28 },
  military: { lift: [0.0, 0.012, 0.018], gain: [1.03, 1.0, 0.93], sat: 0.9, contrast: 0.34, vignette: 0.34 },
  golden: { lift: [0.016, 0.006, -0.004], gain: [1.08, 0.98, 0.84], sat: 1.16, contrast: 0.26, vignette: 0.3 },
  cold: { lift: [0.0, 0.006, 0.022], gain: [0.92, 0.98, 1.08], sat: 0.92, contrast: 0.24, vignette: 0.26 },
  storm: { lift: [0.012, 0.014, 0.018], gain: [0.9, 0.93, 0.97], sat: 0.68, contrast: 0.36, vignette: 0.4 },
  night: { lift: [0.0, 0.01, 0.03], gain: [0.86, 0.95, 1.1], sat: 0.78, contrast: 0.2, vignette: 0.36 },
};

/**
 * Minimal HDR post chain: scene -> quarter-res bright pass -> separable blur -> composite with
 * ACES tone mapping and optional radial motion blur. Disabled entirely on low quality, where the
 * renderer tone-maps directly to the canvas.
 */
export class PostFX {
  enabled = false;
  bloom = 0.5;
  blur = 0;
  /** Heat shimmer: exhaust axis on screen (uv), strength and radius. Strength 0 disables. */
  readonly hazeSeg = new THREE.Vector4();
  haze = 0;
  hazeRadius = 0.02;
  /** Light shafts: sun position on screen (uv) and strength (0 disables). */
  readonly sunUv = new THREE.Vector2(0.5, 0.5);
  rays = 0;
  private raysRT: THREE.WebGLRenderTarget;
  private raysMat: THREE.ShaderMaterial;
  private sceneRT: THREE.WebGLRenderTarget;
  private bloomA: THREE.WebGLRenderTarget;
  private bloomB: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bright: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private composite: THREE.ShaderMaterial;
  private size = new THREE.Vector2();
  /** Photo mode: when set, the scene is drawn with a depth texture and run through the photo pass. */
  photo: PhotoPass | null = null;
  private photoRT: THREE.WebGLRenderTarget | null = null;
  private photoOut: THREE.WebGLRenderTarget | null = null;
  private photoMat: THREE.ShaderMaterial | null = null;
  private vignetteBase = 0.28;

  constructor(private renderer: THREE.WebGLRenderer, msaa: number) {
    const type = THREE.HalfFloatType;
    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { type, samples: msaa, depthBuffer: true });
    this.bloomA = new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false });
    this.bloomB = new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false });
    this.raysRT = new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    this.bright = mk(BRIGHT_FRAG, { tScene: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blurMat = mk(BLUR_FRAG, { tInput: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.raysMat = mk(RAYS_FRAG, { tScene: { value: null }, uSun: { value: this.sunUv }, uAspect: { value: 1 } });
    this.composite = mk(COMPOSITE_FRAG, { tScene: { value: null }, tBloom: { value: null }, tRays: { value: null }, uRays: { value: 0 }, uBloom: { value: 0.5 }, uExposure: { value: 1 }, uBlur: { value: 0 },
      uTime: { value: 0 }, uAspect: { value: 1 }, uHazeSeg: { value: this.hazeSeg }, uHaze: { value: new THREE.Vector2() },
      uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uSat: { value: 1.14 }, uContrast: { value: 0.22 }, uVignette: { value: 0.28 } });
    this.quad = new THREE.Mesh(geo, this.composite);
    this.quad.frustumCulled = false;
  }

  /** Chooses a colour grade preset. */
  setGrade(id: GradeId): void {
    const g = GRADES[id] ?? GRADES.natural, u = this.composite.uniforms;
    (u.uLift.value as THREE.Vector3).fromArray(g.lift);
    (u.uGain.value as THREE.Vector3).fromArray(g.gain);
    u.uSat.value = g.sat;
    u.uContrast.value = g.contrast;
    u.uVignette.value = g.vignette;
    this.vignetteBase = g.vignette;
  }

  setSize(w: number, h: number): void {
    this.size.set(w, h);
    this.sceneRT.setSize(w, h);
    const bw = Math.max(1, Math.floor(w / 4)), bh = Math.max(1, Math.floor(h / 4));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
    this.raysRT.setSize(bw, bh);
    this.photoRT?.setSize(w, h);
    this.photoOut?.setSize(w, h);
  }

  private photoTargets(): { rt: THREE.WebGLRenderTarget; out: THREE.WebGLRenderTarget; mat: THREE.ShaderMaterial } {
    if (!this.photoRT || !this.photoOut || !this.photoMat) {
      const w = Math.max(2, this.size.x), h = Math.max(2, this.size.y);
      this.photoRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, depthTexture: new THREE.DepthTexture(w, h) });
      this.photoOut = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
      this.photoMat = new THREE.ShaderMaterial({
        vertexShader: FS_VERT, fragmentShader: PHOTO_FRAG, depthTest: false, depthWrite: false, toneMapped: false,
        uniforms: {
          tColor: { value: null }, tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() },
          uView: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() }, uShift: { value: new THREE.Vector3() },
          uJetShift: { value: new THREE.Vector3() }, uJetDist: { value: 30 }, uFocus: { value: 30 }, uAperture: { value: 0 },
          uMaxCoc: { value: 0.02 }, uAspect: { value: 1 }, uNear: { value: 1 }, uFar: { value: 1000 },
        },
      });
    }
    return { rt: this.photoRT, out: this.photoOut, mat: this.photoMat };
  }

  /** Frees the photo targets (leaving photo mode). */
  dropPhoto(): void {
    this.photo = null;
    this.photoRT?.depthTexture?.dispose();
    this.photoRT?.dispose();
    this.photoOut?.dispose();
    this.photoMat?.dispose();
    this.photoRT = this.photoOut = null;
    this.photoMat = null;
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.ortho);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, exposure: number): void {
    const r = this.renderer;
    let sceneTex = this.sceneRT.texture;
    const ph = this.photo;
    if (ph && camera instanceof THREE.PerspectiveCamera) {
      const { rt, out, mat } = this.photoTargets();
      r.setRenderTarget(rt);
      r.render(scene, camera);
      const u = mat.uniforms;
      u.tColor.value = rt.texture;
      u.tDepth.value = rt.depthTexture;
      (u.uProj.value as THREE.Matrix4).copy(camera.projectionMatrix);
      (u.uInvProj.value as THREE.Matrix4).copy(camera.projectionMatrixInverse);
      (u.uView.value as THREE.Matrix4).copy(camera.matrixWorldInverse);
      (u.uInvView.value as THREE.Matrix4).copy(camera.matrixWorld);
      (u.uShift.value as THREE.Vector3).copy(ph.shift);
      (u.uJetShift.value as THREE.Vector3).copy(ph.jetShift);
      u.uJetDist.value = ph.jetDist;
      u.uFocus.value = ph.focus;
      u.uAperture.value = ph.aperture;
      u.uMaxCoc.value = 0.022 * ph.aperture + 0.004;
      u.uAspect.value = this.size.x / Math.max(1, this.size.y);
      u.uNear.value = camera.near;
      u.uFar.value = camera.far;
      this.pass(mat, out);
      sceneTex = out.texture;
    } else {
      r.setRenderTarget(this.sceneRT);
      r.render(scene, camera);
    }
    const useBloom = this.bloom > 0.01;
    if (useBloom) {
      this.bright.uniforms.tScene.value = sceneTex;
      (this.bright.uniforms.uTexel.value as THREE.Vector2).set(1 / this.size.x, 1 / this.size.y);
      this.pass(this.bright, this.bloomA);
      const bw = this.bloomA.width, bh = this.bloomA.height;
      for (let i = 0; i < 2; i++) {
        this.blurMat.uniforms.tInput.value = this.bloomA.texture;
        (this.blurMat.uniforms.uDir.value as THREE.Vector2).set((1 + i) / bw, 0);
        this.pass(this.blurMat, this.bloomB);
        this.blurMat.uniforms.tInput.value = this.bloomB.texture;
        (this.blurMat.uniforms.uDir.value as THREE.Vector2).set(0, (1 + i) / bh);
        this.pass(this.blurMat, this.bloomA);
      }
    }
    const useRays = this.rays > 0.01;
    if (useRays) {
      this.raysMat.uniforms.tScene.value = sceneTex;
      this.raysMat.uniforms.uAspect.value = this.size.x / Math.max(1, this.size.y);
      this.pass(this.raysMat, this.raysRT);
    }
    const u = this.composite.uniforms;
    u.tRays.value = this.raysRT.texture;
    u.uRays.value = useRays ? this.rays : 0;
    u.tScene.value = sceneTex;
    u.tBloom.value = this.bloomA.texture;
    u.uBloom.value = useBloom ? this.bloom : 0;
    u.uExposure.value = exposure * (ph ? ph.exposure : 1);
    u.uBlur.value = ph ? 0 : this.blur;
    u.uVignette.value = Math.min(1.2, this.vignetteBase + (ph ? ph.vignette : 0));
    u.uTime.value = performance.now() / 1000;
    u.uAspect.value = this.size.x / Math.max(1, this.size.y);
    (u.uHaze.value as THREE.Vector2).set(this.haze, this.hazeRadius);
    this.pass(this.composite, null);
  }

  /**
   * Starts compiling every program this pipeline uses, for the targets it really draws into (a
   * material drawn into a float target is a different program from one drawn to the screen), so
   * the first frames don't stall on synchronous shader linking.
   */
  warm(scene: THREE.Object3D, camera: THREE.Camera, extra: THREE.Object3D): Promise<unknown> {
    const r = this.renderer, prev = r.getRenderTarget(), jobs: Promise<unknown>[] = [];
    // world objects compile against the scene (its lights, fog and environment); the passes draw a
    // bare quad, so they compile on their own
    const on = (target: THREE.WebGLRenderTarget | null, obj: THREE.Object3D, cam: THREE.Camera, ctx: THREE.Scene | null = null) => {
      r.setRenderTarget(target);
      jobs.push(r.compileAsync(obj, cam, ctx));
    };
    const world = scene instanceof THREE.Scene ? scene : null;
    on(this.sceneRT, scene, camera);
    on(this.sceneRT, extra, camera, world);
    const quad = (m: THREE.Material) => new THREE.Mesh(this.quad.geometry, m);
    on(this.bloomA, quad(this.bright), this.ortho);
    on(this.bloomB, quad(this.blurMat), this.ortho);
    on(this.raysRT, quad(this.raysMat), this.ortho);
    on(null, quad(this.composite), this.ortho);
    r.setRenderTarget(prev);
    return Promise.all(jobs);
  }

  dispose(): void {
    this.dropPhoto();
    this.sceneRT.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
    this.raysRT.dispose();
    this.raysMat.dispose();
    this.quad.geometry.dispose();
    this.bright.dispose();
    this.blurMat.dispose();
    this.composite.dispose();
  }
}
