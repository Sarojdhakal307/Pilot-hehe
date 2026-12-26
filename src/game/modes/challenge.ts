/**
 * Phase 10 challenges (Aerobatic Airshow and the rest): one mode module for all of them. The
 * session for the chosen kind owns the rules; this module owns the shared parts: the time
 * limit, the decision and the short pause before the results, and the record.
 */
import { CHALLENGES, CHALLENGE_MAX, challengeMedal, variantOf, type ChallengeDifficulty, type ChallengeKind } from "../challenge/defs";
import type { ChallengeCtx, ChallengeSession } from "../challenge/session";
import type { ModeHost, ModeModule } from "./types";

export interface ChallengeRun {
  kind: ChallengeKind;
  variant: string;
  difficulty: ChallengeDifficulty;
  session: ChallengeSession;
  /** Seconds since the attempt was decided, or -1. */
  endTimer: number;
  decided: boolean;
  fail: string | null;
  timeLeftAtEnd: number;
  /** Decided by the clock (what was done still counts, but it is not a finish). */
  timedOut?: boolean;
}

function timeLeft(h: ModeHost, r: ChallengeRun): number {
  return Math.max(0, CHALLENGES[r.kind].levels[r.difficulty].timeLimit - h.runTime);
}

function decide(h: ModeHost, r: ChallengeRun, fail: string | null): void {
  if (r.decided) return;
  r.decided = true;
  r.fail = fail;
  r.endTimer = 0;
  r.timeLeftAtEnd = timeLeft(h, r);
  if (fail) {
    h.events.emit("popup", { text: (CHALLENGES[r.kind].failText[fail] ?? fail).toUpperCase(), points: 0, kind: "warn" });
    h.haptic([60, 40, 60]);
  } else {
    const total = r.session.result(h.challengeCtx, null, r.timeLeftAtEnd).score;
    const m = challengeMedal(total);
    h.events.emit("popup", { text: `${m ? m.toUpperCase() : "DONE"} · ${total.toLocaleString()}`, points: 0, kind: m ? "himal" : "bonus" });
    h.audio.chime();
  }
}

export const CHALLENGE: ModeModule = {
  id: "challenge",
  invulnerable: () => false,
  update() { /* no countdown */ },
  step(h, dt) {
    const r = h.challenge;
    if (!r) return;
    r.session.frame?.(h.challengeCtx, dt);
    if (r.endTimer >= 0) {
      r.endTimer += dt;
      if (r.endTimer > 1.6) h.finish(r.fail ? "ended" : r.timedOut ? "timeup" : "completed");
      return;
    }
    if (timeLeft(h, r) <= 0) { r.timedOut = true; decide(h, r, r.session.timeUp(h.challengeCtx)); return; }
    const d = r.session.step(h.challengeCtx, dt);
    if (d) decide(h, r, d.fail);
  },
  hud(h, t) {
    const r = h.challenge;
    if (!r) return;
    const tm = h.challengeTm, def = CHALLENGES[r.kind];
    tm.title = def.name;
    tm.sub = `${variantOf(r.kind, r.variant).name} · ${def.levels[r.difficulty].name}`;
    tm.timeLeft = r.decided ? -1 : timeLeft(h, r);
    r.session.hud(h.challengeCtx, tm);
    t.challenge = tm;
  },
  results(h, rec) {
    const r = h.challenge;
    if (!r) return;
    let fail = r.fail;
    if (rec.outcome === "crashed") fail = "crash";
    else if (!r.decided) fail = r.session.quit(h.challengeCtx);
    const ctx: ChallengeCtx = h.challengeCtx;
    const res = r.session.result(ctx, fail, r.decided ? r.timeLeftAtEnd : 0);
    const score = fail ? 0 : Math.max(0, Math.min(CHALLENGE_MAX, Math.round(res.score)));
    rec.score = score;
    // challenges never stamp the passport or collect himals
    rec.himals = [];
    delete rec.places;
    rec.challenge = {
      kind: r.kind, variant: r.variant, difficulty: r.difficulty, score, medal: fail ? null : challengeMedal(score), fail,
      stats: res.stats, parts: fail ? [] : res.parts,
    };
  },
  teardown(h) {
    h.clearChallenge();
  },
};
