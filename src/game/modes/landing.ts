/**
 * Landing Challenge: fly the approach (hoops on the easier levels), touch down softly on the
 * markers and stop on the runway. Scored out of 10,000; rules live in ../landing/landing.ts.
 */
import { msToKmh } from "../physics/aero";
import {
  DIFFICULTY, FAIL_TEXT, guidance, runwayCoords, scoreLanding,
  type ApproachDef, type LandingDifficulty, type LandingFail, type LandingFrame, type LandingScore, type Touchdown,
} from "../landing/landing";
import type { ApproachHoops } from "../landing/hoops";
import type { JetSpec } from "../physics/aero";
import type { ModeHost, ModeModule } from "./types";

export interface LandingRun {
  approach: ApproachDef;
  difficulty: LandingDifficulty;
  frame: LandingFrame;
  /** Speed to fly the final at (m/s), for this jet at this runway, flaps down. */
  refSpeed: number;
  /** The jet clean, and with landing flaps (set with the gear). */
  baseSpec: JetSpec;
  flapSpec: JetSpec;
  hoops: ApproachHoops | null;
  /** Next hoop to fly through, and how many were flown through (not missed). */
  nextHoop: number;
  hoopsHit: number;
  touchdown: Touchdown | null;
  bounces: number;
  /** Back in the air after a touchdown (a bounce in progress). */
  inAir: boolean;
  stopTimer: number;
  stopped: boolean;
  rollout: number;
  fail: LandingFail | null;
  /** Seconds since the run was decided (stopped or failed); it ends a moment later. */
  endTimer: number;
  score: LandingScore | null;
  gustT: number;
}

const MARGIN = 3; // metres beyond the runway edge before it counts as off the side

function decide(h: ModeHost, L: LandingRun, fail: LandingFail | null): void {
  if (L.endTimer >= 0) return;
  L.fail = fail;
  L.endTimer = 0;
  L.score = scoreLanding(L.approach, L.frame, L.difficulty, { touchdown: L.touchdown, bounces: L.bounces, stopped: L.stopped, rollout: L.rollout, fail });
  if (fail) {
    h.events.emit("popup", { text: FAIL_TEXT[fail].toUpperCase(), points: 0, kind: "warn" });
    h.haptic([60, 40, 60]);
  } else {
    const m = L.score.medal;
    h.events.emit("popup", { text: m ? `${m.toUpperCase()} · ${L.score.total.toLocaleString()}` : `LANDED · ${L.score.total.toLocaleString()}`, points: 0, kind: m ? "himal" : "bonus" });
    h.audio.chime();
  }
}

export const LANDING: ModeModule = {
  id: "landing",
  invulnerable: () => false,
  update() { /* no countdown */ },
  step(h, dt) {
    const L = h.landing;
    if (!L) return;
    const ac = h.ac, diff = DIFFICULTY[L.difficulty];
    // landing flaps come down with the gear
    ac.spec = ac.gearT > 0.98 ? L.flapSpec : L.baseSpec;
    if (L.endTimer >= 0) {
      L.endTimer += dt;
      if (L.endTimer > (L.fail ? 1.8 : 1.4)) h.finish(L.fail ? "ended" : "landed");
      return;
    }
    if (!L.touchdown && h.runTime > diff.timeLimit) { decide(h, L, "timeup"); return; }

    // gusts: two slow sine pairs per axis, so the jet is nudged rather than shaken
    if (diff.gust > 0 && !ac.onGround) {
      L.gustT += dt;
      const t = L.gustT, g = diff.gust;
      ac.vel.x += g * (Math.sin(t * 0.63) + 0.6 * Math.sin(t * 1.71 + 1.3)) * 0.62 * dt;
      ac.vel.z += g * (Math.sin(t * 0.52 + 2.1) + 0.6 * Math.sin(t * 1.37 + 0.4)) * 0.62 * dt;
      ac.vel.y += g * (Math.sin(t * 0.81 + 0.7) + 0.5 * Math.sin(t * 2.3)) * 0.4 * dt;
    }

    // hoops: a hoop is behind once the jet crosses its plane; it counts if the jet went through it
    const hp = L.hoops;
    if (hp && L.nextHoop < hp.count) {
      const o = hp.at(L.nextHoop)!;
      const dx = ac.pos.x - o.x, dy = ac.pos.y - o.y, dz = ac.pos.z - o.z;
      if (dx * o.nx + dz * o.nz > 0) {
        const lateral = Math.hypot(dx - (dx * o.nx + dz * o.nz) * o.nx, dz - (dx * o.nx + dz * o.nz) * o.nz);
        if (Math.hypot(lateral, dy) < hp.radius * 1.25) {
          L.hoopsHit++;
          h.audio.bonus();
        }
        L.nextHoop++;
      }
    }

    const rc = runwayCoords(L.frame, ac.pos.x, ac.pos.z);
    const half = L.frame.width / 2 + MARGIN;
    if (ac.onGround && !L.touchdown) {
      const g = guidance(L.approach, L.frame, ac.pos.x, ac.pos.y, ac.pos.z, (ac.headingDeg() * Math.PI) / 180);
      L.touchdown = { along: rc.along, side: rc.side, sink: h.lastSink, headingErr: g.headingErr, speed: ac.speed };
      L.inAir = false;
      h.events.emit("popup", { text: `TOUCHDOWN · ${h.lastSink.toFixed(1)} m/s`, points: 0, kind: h.lastSink < 1.5 ? "bonus" : "warn" });
      if (rc.along < -15) { decide(h, L, "short"); return; }
      if (Math.abs(rc.side) > half) { decide(h, L, "offside"); return; }
    }
    if (!L.touchdown) return;
    if (!ac.onGround) {
      if (!L.inAir && ac.agl > 1.5) {
        L.inAir = true;
        L.bounces++;
        h.events.emit("popup", { text: "BOUNCE", points: 0, kind: "warn" });
      }
      // climbing away: a touch-and-go, so the next touchdown is the one that counts
      if (ac.agl > 40) { L.touchdown = null; L.inAir = false; }
      return;
    }
    L.inAir = false;
    if (rc.along > L.frame.length + 10) { decide(h, L, "overrun"); return; }
    if (Math.abs(rc.side) > half) { decide(h, L, "offside"); return; }
    if (ac.speed < 2) {
      L.stopTimer += dt;
      if (L.stopTimer > 0.8) {
        L.stopped = true;
        L.rollout = Math.max(0, rc.along - L.touchdown.along);
        decide(h, L, null);
      }
    } else L.stopTimer = 0;
  },
  hud(h, t) {
    const L = h.landing;
    if (!L) return;
    const ac = h.ac, tm = h.landingTm, diff = DIFFICULTY[L.difficulty];
    const g = guidance(L.approach, L.frame, ac.pos.x, ac.pos.y, ac.pos.z, (ac.headingDeg() * Math.PI) / 180);
    tm.name = L.approach.name;
    tm.difficulty = diff.name;
    tm.phase = L.endTimer >= 0 ? "done" : L.touchdown ? "rollout" : g.final ? "final" : "approach";
    tm.guidance = diff.guidance;
    tm.toAim = g.toAim;
    tm.glideDots = g.glideDots;
    tm.locDots = g.locDots;
    tm.steer = g.steer;
    tm.refKmh = msToKmh(L.refSpeed);
    tm.sink = -ac.vel.y;
    tm.timeLeft = L.touchdown ? -1 : Math.max(0, diff.timeLimit - h.runTime);
    tm.hoops = L.hoopsHit;
    tm.hoopsTotal = L.hoops?.count ?? 0;
    t.landing = tm;
  },
  results(h, rec) {
    const L = h.landing;
    if (!L) return;
    if (rec.outcome === "crashed") {
      L.fail = "crash";
      L.score = { total: 0, parts: [], medal: null };
    }
    if (!L.fail && !L.stopped) L.fail = "quit";
    const s = L.score ?? scoreLanding(L.approach, L.frame, L.difficulty, { touchdown: L.touchdown, bounces: L.bounces, stopped: L.stopped, rollout: L.rollout, fail: L.fail });
    const td = L.touchdown;
    rec.score = s.total;
    rec.landing = {
      approach: L.approach.id, difficulty: L.difficulty, score: s.total, medal: s.medal, fail: L.fail,
      sink: td ? Math.round(td.sink * 100) / 100 : null,
      zone: td ? Math.round(td.along - L.approach.aim) : null,
      centre: td ? Math.round(td.side * 10) / 10 : null,
      align: td ? Math.round(td.headingErr * 10) / 10 : null,
      bounces: L.bounces, rollout: L.stopped ? Math.round(L.rollout) : null,
      hoops: L.hoopsHit, hoopsTotal: L.hoops?.count ?? 0, parts: s.parts,
    };
  },
  teardown(h) {
    h.clearLanding();
  },
};
