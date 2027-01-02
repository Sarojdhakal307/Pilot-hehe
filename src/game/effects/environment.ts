import * as THREE from "three";
import type { WorldThemeId } from "../types";
import { themeParams, blendThemes, cloneTheme, baseTheme, type ThemeParams } from "../world/themes";
import { DEG } from "../core/math";

const _c = new THREE.Color(), _c2 = new THREE.Color();

/**
 * Owns the time-of-day/weather state. Its uniforms are shared by reference with every custom
 * material, so one write per frame updates terrain, sky, clouds and water together.
 */
export class Environment {
  readonly uniforms = {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 5e-5 },
    uFogFalloff: { value: 1 / 2500 },
    uFar: { value: 120000 },
    uSkyZenith: { value: new THREE.Color() },
    uSkyHorizon: { value: new THREE.Color() },
    uAmbSky: { value: new THREE.Color() },
    uAmbGround: { value: new THREE.Color() },
    uStars: { value: 0 },
    uNight: { value: 0 },
    uTime: { value: 0 },
    uSnowLine: { value: 5100 },
    uSnowCover: { value: 0 },
    uSunDisc: { value: 1 },
    uCloudColor: { value: new THREE.Color() },
    /** Cloud coverage 0..1 (drifting cloud shadows on the ground). */
    uCloudCover: { value: 0.5 },
    /** 0..1 while the camera is inside a cloud (whites out the sky, fog closes in). */
    uInCloud: { value: 0 },
  };
  readonly sunLight = new THREE.DirectionalLight(0xffffff, 1);
  readonly hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  readonly fog = new THREE.FogExp2(0xaaaaaa, 0.00004);

  /** Haze relative to the themes, which are tuned for the 3x compressed map. */
  private fogScale = 1;
  /** True in the real world, which has its own daylight (see themes.ts). */
  private real = false;

  params: ThemeParams = cloneTheme(baseTheme("noon"));
  private from: ThemeParams = cloneTheme(this.params);
  private target: ThemeParams = cloneTheme(this.params);
  private blend = 1;
  private themeId: WorldThemeId = "noon";
  private autoTime = 0;
  /** Writes the sky of this moment (the real world's live sky), in place of the theme's. */
  private live: ((out: ThemeParams) => void) | null = null;
  /** Light direction the baked terrain shadows were made for. */
  readonly bakedSun = new THREE.Vector3(0, 1, 0);

  constructor() {
    this.sunLight.position.set(0, 1, 0);
    this.sunLight.target.position.set(0, 0, 0);
  }

  /** Switches to the real world's daylight and distances. */
  useReal(): void {
    this.real = true;
    this.fogScale = 0.45;
    this.setTheme(this.themeId, true);
  }

  setTheme(id: WorldThemeId, instant = false): void {
    this.themeId = id;
    this.from = cloneTheme(this.params);
    if (this.live) return; // the live sky stays until it is switched off
    themeParams(id, this.autoTime, this.target, this.real);
    this.blend = instant ? 1 : 0;
    if (instant) this.params = cloneTheme(this.target);
  }

  /** Follow a live sky, or null for the chosen theme again. */
  setLive(live: ((out: ThemeParams) => void) | null, instant = false): void {
    if (!live && !this.live) return;
    this.live = live;
    if (live) live(this.target);
    else themeParams(this.themeId, this.autoTime, this.target, this.real);
    this.from = cloneTheme(this.params);
    this.blend = instant ? 1 : 0;
  }

  get theme(): WorldThemeId {
    return this.themeId;
  }

  /** Advances transitions and the auto day cycle, then writes uniforms and lights. */
  update(dt: number, time: number): void {
    this.uniforms.uTime.value = time;
    if (this.live) this.live(this.target);
    else if (this.themeId === "auto") {
      this.autoTime += dt;
      themeParams("auto", this.autoTime, this.target, this.real);
    }
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt / 2.2);
      const s = this.blend * this.blend * (3 - 2 * this.blend);
      blendThemes(this.from, this.target, s, this.params);
    } else {
      blendThemes(this.target, this.target, 0, this.params);
    }
    this.apply();
  }

  private apply(): void {
    const p = this.params, u = this.uniforms;
    const el = p.sunElev * DEG, az = p.sunAzim * DEG;
    u.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    u.uSunColor.value.setRGB(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    u.uFogColor.value.setRGB(p.fogColor[0], p.fogColor[1], p.fogColor[2]);
    u.uFogDensity.value = p.fogDensity * this.fogScale;
    u.uFogFalloff.value = p.fogFalloff;
    u.uSkyZenith.value.setRGB(p.skyZenith[0], p.skyZenith[1], p.skyZenith[2]);
    u.uSkyHorizon.value.setRGB(p.skyHorizon[0], p.skyHorizon[1], p.skyHorizon[2]);
    u.uAmbSky.value.setRGB(p.ambSky[0], p.ambSky[1], p.ambSky[2]);
    u.uAmbGround.value.setRGB(p.ambGround[0], p.ambGround[1], p.ambGround[2]);
    u.uStars.value = p.stars;
    u.uNight.value = p.night;
    u.uSnowLine.value = p.snowLine;
    u.uSnowCover.value = p.snowCover;
    u.uSunDisc.value = p.sunDisc;
    u.uCloudColor.value.setRGB(p.cloudColor[0], p.cloudColor[1], p.cloudColor[2]);
    u.uCloudCover.value = p.clouds;

    // Lights for the standard materials (jet, trees). Intensities are tuned to match the terrain shader.
    this.sunLight.color.setRGB(p.sunColor[0], p.sunColor[1], p.sunColor[2]);
    this.sunLight.intensity = 1.4;
    this.hemiLight.color.setRGB(p.ambSky[0], p.ambSky[1], p.ambSky[2]);
    this.hemiLight.groundColor.setRGB(p.ambGround[0], p.ambGround[1], p.ambGround[2]);
    this.hemiLight.intensity = 1.6;
    this.fog.color.setRGB(p.fogColor[0], p.fogColor[1], p.fogColor[2]);
    this.fog.density = p.fogDensity * 1.2 * this.fogScale;
  }

  /**
   * Inside a cloud: fog closes in to a few hundred metres in the cloud's own lit colour. Applied
   * after update() each frame, on top of the theme's fog.
   */
  applyCloudImmersion(k: number, camY: number): void {
    const u = this.uniforms;
    u.uInCloud.value = k;
    if (k <= 0.001) return;
    const p = this.params;
    _c.setRGB(p.cloudColor[0], p.cloudColor[1], p.cloudColor[2])
      .multiply(_c2.setRGB(p.sunColor[0] * 0.32 + p.ambSky[0] * 0.75, p.sunColor[1] * 0.32 + p.ambSky[1] * 0.75, p.sunColor[2] * 0.32 + p.ambSky[2] * 0.75));
    u.uFogColor.value.lerp(_c, k);
    // the height-fog integral thins with altitude; undo that so cloud fog is the same at any height
    const want = 2.6e-3 * k;
    u.uFogDensity.value = Math.max(u.uFogDensity.value, want / Math.exp(-Math.max(camY, 0) * p.fogFalloff));
    this.fog.color.copy(u.uFogColor.value);
    this.fog.density = Math.max(this.fog.density, 1.6e-3 * k);
  }

  /** Places the directional light relative to a focus point (only direction matters without shadow maps). */
  placeSun(focus: THREE.Vector3): void {
    const d = this.uniforms.uSunDir.value;
    this.sunLight.position.set(focus.x + d.x * 1000, focus.y + d.y * 1000, focus.z + d.z * 1000);
    this.sunLight.target.position.copy(focus);
    this.sunLight.target.updateMatrixWorld();
  }

  /** True when the light has moved enough since the last bake to justify re-baking terrain shadows. */
  sunNeedsRebake(): boolean {
    return this.bakedSun.angleTo(this.uniforms.uSunDir.value) > 2.5 * DEG;
  }
}
