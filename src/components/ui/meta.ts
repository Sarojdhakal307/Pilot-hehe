import type { Start } from "@/game/types";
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

export const START_NAME: Record<Start, string> = {
  kathmandu: "Kathmandu runway", lukla: "Lukla runway", "pokhara-air": "Over Pokhara", "everest-air": "Near Everest",
  dhangadhi: "Dhangadhi runway", surkhet: "Surkhet runway", nepalgunj: "Nepalgunj runway", simikot: "Simikot runway", jumla: "Jumla runway", lumbini: "Lumbini runway",
  jomsom: "Jomsom runway", pokhara: "Pokhara runway", bharatpur: "Bharatpur runway", simara: "Simara runway", janakpur: "Janakpur runway", tumlingtar: "Tumlingtar runway",
  biratnagar: "Biratnagar runway", bhadrapur: "Bhadrapur runway",
};
