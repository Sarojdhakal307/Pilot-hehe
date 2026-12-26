// Challenge kind → session factory. Kept apart from defs.ts so the menus don't load the rules.
import type { ChallengeKind } from "./defs";
import type { SessionFactory } from "./session";
import { airshowSession } from "./airshowSession";
import { formationSession } from "./formationSession";
import { trialsSession } from "./trialsSession";
import { rescueSession } from "./rescueSession";
import { stormSession } from "./stormSession";

export const SESSIONS: Record<ChallengeKind, SessionFactory> = {
  airshow: airshowSession,
  formation: formationSession,
  trials: trialsSession,
  rescue: rescueSession,
  storm: stormSession,
};
