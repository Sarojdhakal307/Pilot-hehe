// Where a flight can begin, on each map. Shared by the menus, the protocol and the server.
import type { WorldId } from "../geo/worlds";
import type { RealAirport, Start, StartLocation } from "../types";

export const CLASSIC_STARTS: readonly StartLocation[] = ["kathmandu", "lukla", "pokhara-air", "everest-air"];
/** Airports of the real world only, west to east. */
export const REAL_AIRPORTS: readonly RealAirport[] = [
  "dhangadhi", "surkhet", "nepalgunj", "simikot", "jumla", "lumbini", "jomsom", "pokhara", "bharatpur", "simara", "janakpur", "tumlingtar", "biratnagar", "bhadrapur",
];
const REAL_STARTS: readonly Start[] = [...CLASSIC_STARTS, ...REAL_AIRPORTS];

export const startsIn = (world: WorldId): readonly Start[] => (world === "real" ? REAL_STARTS : CLASSIC_STARTS);
export const isStart = (v: unknown): v is Start => typeof v === "string" && (REAL_STARTS as readonly string[]).includes(v);

/** The place itself if the classic map has it, else Kathmandu. */
export const classicStart = (s: Start): StartLocation => ((CLASSIC_STARTS as readonly Start[]).includes(s) ? (s as StartLocation) : "kathmandu");
export const startOn = (world: WorldId, s: Start): Start => (world === "real" ? s : classicStart(s));
