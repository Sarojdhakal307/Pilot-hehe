// Cosmetic rewards: callsign titles, profile banners and earned paints. None of them changes how a
// jet flies. Titles and paints are seen by other players, so they unlock by level only: the game
// server can check a level against the XP it refereed itself. Banners are only seen by the pilot.
import type { SkinId } from "../aircraft/paints";
import type { Progress } from "./progress";
import { levelFor } from "./levels";

export interface Title {
  id: string;
  name: string;
  level: number;
}

export const TITLES: Title[] = [
  { id: "rookie", name: "Rookie", level: 1 },
  { id: "valley-flyer", name: "Valley Flyer", level: 3 },
  { id: "ridge-runner", name: "Ridge Runner", level: 6 },
  { id: "khumbu-regular", name: "Khumbu Regular", level: 10 },
  { id: "cloud-walker", name: "Cloud Walker", level: 15 },
  { id: "icefall-pilot", name: "Icefall Pilot", level: 21 },
  { id: "summit-hunter", name: "Summit Hunter", level: 28 },
  { id: "eight-thousand", name: "Eight-Thousander", level: 36 },
  { id: "himalayan-ace", name: "Himalayan Ace", level: 45 },
  { id: "roof-of-the-world", name: "Roof of the World", level: 55 },
];

export const titleById = new Map(TITLES.map((t) => [t.id, t]));

/** The level an earned paint needs. Every other paint is free for everyone. */
export const PAINT_LEVEL: Partial<Record<SkinId, number>> = { alpenglow: 8, glacier: 16, summit: 25 };

export function paintUnlocked(skin: SkinId, level: number): boolean {
  return level >= (PAINT_LEVEL[skin] ?? 0);
}

export function titleUnlocked(id: string, level: number): boolean {
  const t = titleById.get(id);
  return !!t && level >= t.level;
}

export type BannerReq = { level: number } | { achievement: string };

export interface Banner {
  id: string;
  name: string;
  /** CSS background for the banner strip. */
  css: string;
  req: BannerReq;
}

export const BANNERS: Banner[] = [
  { id: "dawn", name: "Valley dawn", css: "linear-gradient(100deg,#1d2a3f 0%,#3b4f6b 55%,#c77d5b 100%)", req: { level: 1 } },
  { id: "monsoon", name: "Monsoon", css: "linear-gradient(100deg,#17262a 0%,#2f4d4f 60%,#5f8278 100%)", req: { level: 5 } },
  { id: "prayer", name: "Prayer flags", css: "linear-gradient(90deg,#2b59c3 0 20%,#f2f2ee 20% 40%,#c8102e 40% 60%,#1f8f4e 60% 80%,#e8b500 80% 100%)", req: { achievement: "eight-thousander" } },
  { id: "glacier", name: "Glacier", css: "linear-gradient(100deg,#0f2433 0%,#2d6a8a 55%,#bfe3f0 100%)", req: { level: 12 } },
  { id: "khumbu-night", name: "Khumbu night", css: "radial-gradient(120% 140% at 85% 0%,#33406b 0%,#10142a 55%,#06070f 100%)", req: { level: 20 } },
  { id: "talon", name: "Black Talon", css: "repeating-linear-gradient(135deg,#1a1c20 0 14px,#24272c 14px 28px)", req: { achievement: "ace-in-a-day" } },
  { id: "alpenglow", name: "Alpenglow", css: "linear-gradient(100deg,#3a2240 0%,#b4485e 55%,#f5c6a5 100%)", req: { achievement: "himal-collector" } },
  { id: "crimson", name: "Crimson", css: "linear-gradient(100deg,#3b0710 0%,#9d1028 60%,#dc143c 100%)", req: { level: 30 } },
];

export const bannerById = new Map(BANNERS.map((b) => [b.id, b]));

export function bannerUnlocked(b: Banner, p: Progress): boolean {
  return "level" in b.req ? levelFor(p.xp).level >= b.req.level : p.achievements[b.req.achievement] !== undefined;
}

/** Most badges (earned achievements) shown on the profile card. */
export const MAX_BADGES = 3;
