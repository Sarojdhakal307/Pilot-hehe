// Achievements: pure tests over a pilot's progress. Shown as badges on the pilot profile.
import { CHAPTERS } from "../combat/campaign";
import { COURSE_IDS } from "../race/courses";
import { HIMALS, PLACES } from "../himals/himals";
import type { Progress } from "./progress";

export type AchievementGroup = "explore" | "precision" | "race" | "combat" | "crew" | "career";

export const GROUP_NAMES: Record<AchievementGroup, string> = {
  explore: "Exploring", precision: "Precision", race: "Racing", combat: "Combat", crew: "Crew and co-op", career: "Career",
};

export interface Achievement {
  id: string;
  name: string;
  /** What to do, written as an instruction. */
  how: string;
  group: AchievementGroup;
  /** Icon name from the UI icon set. */
  icon: string;
  test(p: Progress, ctx: AchievementContext): boolean;
  /** Progress towards it, for the locked list: [done, needed]. */
  meter?(p: Progress, ctx: AchievementContext): [number, number];
}

export interface AchievementContext {
  /** Strike chapters won: start location → difficulties beaten. */
  strike: Partial<Record<string, string[]>>;
}

const has = (p: Progress, id: string) => p.passport[id] !== undefined;
const eight = HIMALS.filter((h) => h.height >= 8000);
const hours = (p: Progress) => p.records.airtime / 3600;
const chaptersWon = (ctx: AchievementContext) => CHAPTERS.filter((c) => (ctx.strike[c.start]?.length ?? 0) > 0).length;

const A = (a: Achievement) => a;

export const ACHIEVEMENTS: Achievement[] = [
  // ---- exploring
  A({ id: "first-sortie", name: "First sortie", how: "Finish your first flight.", group: "explore", icon: "play",
    test: (p) => p.flights >= 1 }),
  A({ id: "eight-thousander", name: "Eight-thousander", how: "Fly past any peak over 8,000 m.", group: "explore", icon: "peak",
    test: (p) => eight.some((h) => has(p, h.id)) }),
  A({ id: "sagarmatha", name: "Forehead of the sky", how: "Fly past Sagarmatha (Everest), 8,849 m.", group: "explore", icon: "star",
    test: (p) => has(p, "everest") }),
  A({ id: "khumbu-trio", name: "Khumbu trio", how: "Fly past Sagarmatha, Lhotse and Makalu.", group: "explore", icon: "terrain",
    test: (p) => ["everest", "lhotse", "makalu"].every((id) => has(p, id)),
    meter: (p) => [["everest", "lhotse", "makalu"].filter((id) => has(p, id)).length, 3] }),
  A({ id: "valley-hop", name: "Valley to valley", how: "Fly past Kathmandu and Pokhara in one flight.", group: "explore", icon: "map",
    test: (p) => p.flags.valleyHop }),
  A({ id: "himal-collector", name: "Himal collector", how: `Fly past all ${HIMALS.length} himals.`, group: "explore", icon: "peak",
    test: (p) => HIMALS.every((h) => has(p, h.id)), meter: (p) => [HIMALS.filter((h) => has(p, h.id)).length, HIMALS.length] }),
  A({ id: "passport-full", name: "Full passport", how: `Stamp all ${PLACES.length} places in the passport.`, group: "explore", icon: "shield",
    test: (p) => PLACES.every((h) => has(p, h.id)), meter: (p) => [PLACES.filter((h) => has(p, h.id)).length, PLACES.length] }),

  // ---- precision
  A({ id: "touchdown", name: "Wheels down", how: "Land the jet.", group: "precision", icon: "runway",
    test: (p) => p.landings.total >= 1 }),
  A({ id: "greaser", name: "Greaser", how: "Touch down at under 1.5 m/s of sink.", group: "precision", icon: "check",
    test: (p) => p.landings.smooth >= 1 }),
  A({ id: "ten-greasers", name: "Feather touch", how: "Make 10 smooth touchdowns.", group: "precision", icon: "check",
    test: (p) => p.landings.smooth >= 10, meter: (p) => [Math.min(10, p.landings.smooth), 10] }),
  A({ id: "nap-of-earth", name: "Nap of the earth", how: "Pass under 15 m above ground and finish the flight without crashing.", group: "precision", icon: "terrain",
    test: (p) => p.records.lowestPass > 0 && p.records.lowestPass < 15 }),
  A({ id: "supersonic", name: "Through the barrier", how: "Reach 1,235 km/h, the speed of sound at sea level.", group: "precision", icon: "bolt",
    test: (p) => p.records.topSpeed >= 1235 }),
  A({ id: "mission-done", name: "Mission accomplished", how: "Complete a Mission flight.", group: "precision", icon: "target",
    test: (p) => p.missions >= 1 }),

  // ---- racing
  A({ id: "first-finish", name: "Chequered flag", how: "Finish a race.", group: "race", icon: "race",
    test: (p) => p.races.finished >= 1 }),
  A({ id: "every-course", name: "Course regular", how: `Finish all ${COURSE_IDS.length} race courses.`, group: "race", icon: "map",
    test: (p) => COURSE_IDS.every((c) => p.races.courses.includes(c)), meter: (p) => [COURSE_IDS.filter((c) => p.races.courses.includes(c)).length, COURSE_IDS.length] }),
  A({ id: "podium", name: "Podium", how: "Finish in the top three of an online race.", group: "race", icon: "trophy",
    test: (p) => p.races.podiums >= 1 }),
  A({ id: "race-win", name: "First past the post", how: "Win an online race.", group: "race", icon: "trophy",
    test: (p) => p.races.wins >= 1 }),

  // ---- combat
  A({ id: "first-kill", name: "Splash one", how: "Shoot down an aircraft.", group: "combat", icon: "target",
    test: (p) => p.battles.kills >= 1 }),
  A({ id: "ace-in-a-day", name: "Ace in a day", how: "Shoot down 5 aircraft in one battle.", group: "combat", icon: "star",
    test: (p) => p.records.mostKills >= 5 }),
  A({ id: "chapter-won", name: "Holding the line", how: "Win a Strike chapter.", group: "combat", icon: "strike",
    test: (_p, ctx) => chaptersWon(ctx) >= 1 }),
  A({ id: "campaign", name: "Roof of the world", how: `Win all ${CHAPTERS.length} Strike chapters.`, group: "combat", icon: "shield",
    test: (_p, ctx) => chaptersWon(ctx) >= CHAPTERS.length, meter: (_p, ctx) => [chaptersWon(ctx), CHAPTERS.length] }),
  A({ id: "ace-chapter", name: "Ace", how: "Win a Strike chapter on Ace.", group: "combat", icon: "star",
    test: (_p, ctx) => CHAPTERS.some((c) => ctx.strike[c.start]?.includes("ace")) }),
  A({ id: "dogfight-win", name: "Last one flying", how: "Win a Dogfight.", group: "combat", icon: "dogfight",
    test: (p) => p.battles.dogfightWins >= 1 }),

  // ---- crew and co-op
  A({ id: "wingmen", name: "Wingmen", how: "Win a Strike chapter with another pilot in the room.", group: "crew", icon: "formation",
    test: (p) => p.battles.coopWins >= 1 }),
  A({ id: "two-seat", name: "Two in the cockpit", how: "Fly a battle with a second crew member aboard.", group: "crew", icon: "crew",
    test: (p) => p.battles.crewed >= 1 }),

  // ---- career
  A({ id: "hour-one", name: "First hour", how: "Log one hour of flying.", group: "career", icon: "history",
    test: (p) => hours(p) >= 1, meter: (p) => [Math.min(60, Math.floor(p.records.airtime / 60)), 60] }),
  A({ id: "ten-hours", name: "Ten hours", how: "Log ten hours of flying.", group: "career", icon: "history",
    test: (p) => hours(p) >= 10, meter: (p) => [Math.min(10, Math.floor(hours(p))), 10] }),
  A({ id: "fifty-flights", name: "Regular", how: "Fly 50 times.", group: "career", icon: "gauge",
    test: (p) => p.flights >= 50, meter: (p) => [Math.min(50, p.flights), 50] }),
];

export const ACHIEVEMENT_IDS = ACHIEVEMENTS.map((a) => a.id);
export const achievementById = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));

/** Achievements newly met by this progress, in list order. */
export function newlyEarned(p: Progress, ctx: AchievementContext): Achievement[] {
  return ACHIEVEMENTS.filter((a) => p.achievements[a.id] === undefined && a.test(p, ctx));
}
