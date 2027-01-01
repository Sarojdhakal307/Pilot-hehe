import type { StartLocation } from "@/game/types";
import { COURSES } from "@/game/race/courses";
import type { IconName } from "./icons";

export type MenuMode = "explore" | "race" | "strike" | "dogfight" | "challenges";

/** Mode names, one-line pitches, icons and the accent colour each mode wears across the menus. */
export const MODE_META: Record<MenuMode, { icon: IconName; label: string; line: string; color: string }> = {
  explore: { icon: "explore", label: "Explore", line: "Free flight · find the ten himals", color: "#3fc287" },
  race: { icon: "race", label: "Race", line: `${Object.keys(COURSES).length} courses · solo or live`, color: "#f2a93b" },
  strike: { icon: "strike", label: "Strike", line: "Story campaign vs the Black Talon", color: "#ef5560" },
  dogfight: { icon: "dogfight", label: "Dogfight", line: "Pilots vs pilots · teams or all-out", color: "#5b95ff" },
  challenges: { icon: "trophy", label: "Challenges", line: "Landings, airshows · medals to win", color: "#c79bff" },
};

/** The Landing Challenge's accent (it lives in the Challenges hub). */
export const LANDING_ACCENT = "#3cc6d8";

export const START_NAME: Record<StartLocation, string> = {
  kathmandu: "Kathmandu runway", lukla: "Lukla runway", "pokhara-air": "Over Pokhara", "everest-air": "Near Everest",
};

/** The Real Nepal preview has no runways yet and covers Kathmandu to Everest, so it has two starts, both in the air. */
export const PREVIEW_STARTS: StartLocation[] = ["pokhara-air", "everest-air"];
export function startName(s: StartLocation, preview = false): string {
  return !preview ? START_NAME[s] : s === "kathmandu" || s === "pokhara-air" ? "Over Kathmandu" : "Over Lukla";
}
