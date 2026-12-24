// Strike campaign (story chapters and difficulty) and dogfight teams. Shared by the browser, the
// game server and the public site, so every number here is the one actually played.
import type { StartLocation } from "../types";

export type Difficulty = "recruit" | "pilot" | "ace";
export const DIFFICULTIES: Difficulty[] = ["recruit", "pilot", "ace"];

export interface DifficultyDef {
  label: string;
  blurb: string;
  /** Added to the bandits' sustained G. */
  g: number;
  /** Multiplies the bandits' gun aim error (bigger = they miss more). */
  aim: number;
  /** Added to the number of bandits in each wave (never below one). */
  size: number;
  /** First wave in which bandits carry missiles. */
  missileWave: number;
  /** Multiplies damage the bandits do to player jets. */
  damageTaken: number;
  /** Multiplies bandit hit points. */
  hp: number;
}

export const DIFFICULTY: Record<Difficulty, DifficultyDef> = {
  recruit: { label: "Recruit", blurb: "Smaller waves, slower bandits that miss a lot, missiles only near the end. Your jet takes half damage.", g: -1.5, aim: 1.9, size: -1, missileWave: 4, damageTaken: 0.5, hp: 0.8 },
  pilot: { label: "Pilot", blurb: "A fair fight. Bandits turn well and fire missiles from the second wave.", g: 0, aim: 1.15, size: 0, missileWave: 2, damageTaken: 0.8, hp: 1 },
  ace: { label: "Ace", blurb: "Full waves of sharp, hard-turning fighters with missiles from the start.", g: 1, aim: 0.75, size: 1, missileWave: 1, damageTaken: 1.1, hp: 1.15 },
};

export function isDifficulty(v: unknown): v is Difficulty {
  return typeof v === "string" && (DIFFICULTIES as string[]).includes(v);
}

export interface Chapter {
  n: number;
  /** The arena this chapter is fought over (also the room's start location). */
  start: StartLocation;
  title: string;
  place: string;
  waves: number;
  /** One-line hook for menus. */
  hook: string;
  /** The briefing read before take-off. */
  briefing: string;
  /** Name of the leader who joins the final wave. */
  leader: string;
}

export const CHAPTERS: Chapter[] = [
  {
    n: 1, start: "pokhara-air", title: "First Light", place: "Pokhara valley", waves: 3, leader: "Talon Scout Lead",
    hook: "Talon scouts are probing Phewa Lake at dawn.",
    briefing: "At first light, radar at Pokhara picked up unmarked fighters low over Phewa Lake. They are Black Talon scouts, testing how fast we answer. Get airborne, meet them over the valley and send them home before they map our defences.",
  },
  {
    n: 2, start: "kathmandu", title: "Valley Shield", place: "Kathmandu valley", waves: 4, leader: "Talon Strike Lead",
    hook: "A strike package is heading for the capital.",
    briefing: "The scouts were a feint. A full strike package is crossing the hills toward the Kathmandu valley. Hold the airspace over the city. Every wave you break up is one that never reaches the valley floor.",
  },
  {
    n: 3, start: "lukla", title: "Gorge Run", place: "Dudh Koshi gorge", waves: 5, leader: "Talon Hunter Lead",
    hook: "Hunt them down in the narrow gorge below Lukla.",
    briefing: "The Talon fall back into the Dudh Koshi gorge, where walls of rock hide them from ground radar. Follow them in. Fly low, watch the cliffs, and don't let them use the valley to circle behind you.",
  },
  {
    n: 4, start: "everest-air", title: "Roof of the World", place: "Khumbu, Everest", waves: 5, leader: "Talon Commander",
    hook: "The final battle in the shadow of Sagarmatha.",
    briefing: "The Black Talon have staked everything on one last push from the Khumbu. Their commander flies the final wave in person. Win the sky over Sagarmatha and the Himalaya are ours again.",
  },
];

export function chapterFor(start: StartLocation): Chapter {
  return CHAPTERS.find((c) => c.start === start) ?? CHAPTERS[0];
}

/** The story, as told on the help page and in the Strike menu. */
export const STORY = {
  title: "The Black Talon",
  intro:
    "The Black Talon are a private air force for hire: unmarked grey jets, no flag and no country, flown by whoever pays. This season they have moved into the Himalaya, closing the skies over the valleys one by one. Only the Himal Squadron stands in their way: a volunteer wing of pilots based in Pokhara, flying anything that can still carry a cannon.",
  outro: "Four chapters, from the lakes of Pokhara to the summit of Sagarmatha. Fly them alone or with a squad, at the difficulty you choose.",
};

/** Dogfight teams. */
export const TEAMS = [
  { name: "Crimson", color: 0xdc143c, css: "#ff4d6d" },
  { name: "Azure", color: 0x2f6fe0, css: "#5fa8ff" },
] as const;
/** Team dogfight: the first team to this many kills wins. */
export const TEAM_KILLS = 15;
