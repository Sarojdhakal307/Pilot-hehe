import type { QualityPreset } from "../types";
import type { TerrainQuality } from "../terrain/chunks";

export interface QualityTier {
  name: string;
  pixelRatioCap: number;
  terrain: TerrainQuality;
  clouds: number; // density 0..1
  postfx: boolean;
  msaa: number;
  trees: number; // instance capacity per species
  villages: number;
  far: number; // camera far plane (m)
  plumes: boolean;
}

/** Tiers from cheapest to richest. Auto moves between them; presets pin one. */
export const TIERS: QualityTier[] = [
  {
    name: "low", pixelRatioCap: 1, clouds: 0.3, postfx: false, msaa: 0, trees: 1200, villages: 600, far: 70000, plumes: false,
    terrain: { radius: 4, ringRes: [32, 32, 16, 8, 8], farStep: 1200, trees: 220 },
  },
  {
    name: "medium", pixelRatioCap: 1.5, clouds: 0.6, postfx: false, msaa: 0, trees: 3500, villages: 1500, far: 95000, plumes: true,
    terrain: { radius: 6, ringRes: [48, 48, 32, 16, 16, 8, 8], farStep: 900, trees: 500 },
  },
  {
    name: "high", pixelRatioCap: 2, clouds: 1, postfx: true, msaa: 4, trees: 6500, villages: 2600, far: 130000, plumes: true,
    terrain: { radius: 8, ringRes: [64, 64, 48, 32, 32, 16, 16, 8, 8], farStep: 600, trees: 900 },
  },
];

export function presetTier(p: QualityPreset, isMobile: boolean): number {
  if (p === "low") return 0;
  if (p === "medium") return 1;
  if (p === "high") return 2;
  return isMobile ? 0 : 2; // desktop starts rich and steps down; mobile starts lean and climbs
}

/**
 * Watches frame times. Dynamic resolution reacts first (cheap, instant); tier changes need a
 * sustained trend so streaming isn't thrashed.
 */
export class QualityManager {
  tier: number;
  /** Render scale applied on top of the pixel-ratio cap (0.55..1). */
  scale = 1;
  auto: boolean;
  fps = 60;
  private acc = 0;
  private frames = 0;
  private lowStreak = 0;
  private highStreak = 0;
  private warmup = 3;
  private target: number;

  constructor(preset: QualityPreset, isMobile: boolean) {
    this.tier = presetTier(preset, isMobile);
    this.auto = preset === "auto";
    this.target = isMobile ? 40 : 55;
  }

  setPreset(preset: QualityPreset, isMobile: boolean): void {
    this.auto = preset === "auto";
    this.tier = presetTier(preset, isMobile);
    this.scale = 1;
    this.warmup = 2;
  }

  /** Returns "tier" when the tier changed, "scale" when only the render scale changed. */
  sample(frameDt: number): "tier" | "scale" | null {
    this.acc += frameDt;
    this.frames++;
    if (this.acc < 1) return null;
    this.fps = this.frames / this.acc;
    this.acc = 0;
    this.frames = 0;
    if (this.warmup > 0) { this.warmup--; return null; }
    if (!this.auto) return null;
    if (this.fps < this.target - 6) {
      this.lowStreak++;
      this.highStreak = 0;
      if (this.scale > 0.7) { this.scale = Math.max(0.7, this.scale - 0.1); return "scale"; }
      if (this.lowStreak >= 3 && this.tier > 0) { this.tier--; this.scale = 0.9; this.lowStreak = 0; this.warmup = 2; return "tier"; }
      if (this.scale > 0.55) { this.scale = Math.max(0.55, this.scale - 0.05); return "scale"; }
    } else if (this.fps > this.target + 4) {
      this.highStreak++;
      this.lowStreak = 0;
      if (this.scale < 1 && this.highStreak >= 2) { this.scale = Math.min(1, this.scale + 0.05); return "scale"; }
      // fps is capped by vsync, so holding ~60 for a while is the only headroom signal we get
      if (this.highStreak >= 6 && this.tier < TIERS.length - 1 && this.fps > 57) {
        this.tier++;
        this.highStreak = 0;
        this.warmup = 3;
        return "tier";
      }
    } else {
      this.lowStreak = 0;
      this.highStreak = 0;
    }
    return null;
  }
}
