import type { GameMode } from "../types";
import { DOGFIGHT, STRIKE } from "./battle";
import { FREE, MISSION, SCORE_ATTACK } from "./explore";
import { RACE } from "./race";
import { LANDING } from "./landing";
import { CHALLENGE } from "./challenge";
import type { ModeModule } from "./types";

export type { ModeHost, ModeModule } from "./types";

const MODES: Record<GameMode, ModeModule> = {
  free: FREE, mission: MISSION, score: SCORE_ATTACK, race: RACE, combat: STRIKE, dogfight: DOGFIGHT, landing: LANDING, challenge: CHALLENGE,
};

export function modeModule(mode: GameMode): ModeModule {
  return MODES[mode];
}
