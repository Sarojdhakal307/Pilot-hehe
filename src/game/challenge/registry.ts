// Challenge kind → session factory. Kept apart from defs.ts so the menus don't load the rules.
import type { ChallengeKind } from "./defs";
import type { SessionFactory } from "./session";
import { airshowSession } from "./airshowSession";
import { formationSession } from "./formationSession";

export const SESSIONS: Record<ChallengeKind, SessionFactory> = {
  airshow: airshowSession,
  formation: formationSession,
};
