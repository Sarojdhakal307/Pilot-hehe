import * as THREE from "three";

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

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uExposure;
uniform float uBlur;
varying vec2 vUv;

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
  vec3 c = texture2D(tScene, vUv).rgb;
  if (uBlur > 0.001) {
    // radial speed blur, stronger toward the edges
    vec2 d = (vUv - 0.5) * uBlur * 0.06 * length(vUv - 0.5) * 2.0;
    for (int i = 1; i < 6; i++) c += texture2D(tScene, vUv - d * float(i)).rgb;
    c /= 6.0;
  }
  c += texture2D(tBloom, vUv).rgb * uBloom;
  c = aces(c);
  // grade: a touch more saturation and contrast than plain ACES, and a soft lens vignette
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(mix(vec3(luma), c, 1.14), 0.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
  vec2 vq = vUv - 0.5;
  c *= 1.0 - 0.28 * pow(dot(vq, vq) * 2.2, 1.6);
  c = toSRGB(c);
  // tiny dither against banding in the sky
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}
`;

/**
 * Minimal HDR post chain: scene -> quarter-res bright pass -> separable blur -> composite with
 * ACES tone mapping and optional radial motion blur. Disabled entirely on low quality, where the
 * renderer tone-maps directly to the canvas.
 */
export class PostFX {
  enabled = false;
  bloom = 0.5;
  blur = 0;
  private sceneRT: THREE.WebGLRenderTarget;
  private bloomA: THREE.WebGLRenderTarget;
  private bloomB: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bright: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private composite: THREE.ShaderMaterial;
  private size = new THREE.Vector2();

  constructor(private renderer: THREE.WebGLRenderer, msaa: number) {
    const type = THREE.HalfFloatType;
    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { type, samples: msaa, depthBuffer: true });
    this.bloomA = new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false });
    this.bloomB = new THREE.WebGLRenderTarget(2, 2, { type, depthBuffer: false });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    this.bright = mk(BRIGHT_FRAG, { tScene: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.blurMat = mk(BLUR_FRAG, { tInput: { value: null }, uDir: { value: new THREE.Vector2() } });
    this.composite = mk(COMPOSITE_FRAG, { tScene: { value: null }, tBloom: { value: null }, uBloom: { value: 0.5 }, uExposure: { value: 1 }, uBlur: { value: 0 } });
    this.quad = new THREE.Mesh(geo, this.composite);
    this.quad.frustumCulled = false;
  }

  setSize(w: number, h: number): void {
    this.size.set(w, h);
    this.sceneRT.setSize(w, h);
    const bw = Math.max(1, Math.floor(w / 4)), bh = Math.max(1, Math.floor(h / 4));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quad, this.ortho);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, exposure: number): void {
    const r = this.renderer;
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);
    const useBloom = this.bloom > 0.01;
    if (useBloom) {
      this.bright.uniforms.tScene.value = this.sceneRT.texture;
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
    const u = this.composite.uniforms;
    u.tScene.value = this.sceneRT.texture;
    u.tBloom.value = this.bloomA.texture;
    u.uBloom.value = useBloom ? this.bloom : 0;
    u.uExposure.value = exposure;
    u.uBlur.value = this.blur;
    this.pass(this.composite, null);
  }

  dispose(): void {
    this.sceneRT.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
    this.quad.geometry.dispose();
    this.bright.dispose();
    this.blurMat.dispose();
    this.composite.dispose();
  }
}
