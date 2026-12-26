/**
 * Explore: free flight (no crashes), the Himal mission (visit every peak) and score attack
 * (five minutes). All three score the flight, reward landmark visits and end on a safe landing.
 */
import { HIMALS, PLACES } from "../himals/himals";
import { msToKmh } from "../physics/aero";
import { HIMAL_FIRST_VISIT, HIMAL_LOW_PASS, LANDMARK_FIRST_VISIT, MISSION_COMPLETE } from "../scoring/scoring";
import { tickComplete, type ModeHost, type ModeModule } from "./types";

export const SCORE_ATTACK_SECONDS = 300;

type ExploreId = "free" | "mission" | "score";

/** Landmark and Himal visits: bonuses, chime and the HUD event. */
export function visitPlaces(h: ModeHost): void {
  const ac = h.ac;
  for (let i = 0; i < h.places.length; i++) {
    if (h.visited[i]) continue;
    const p = h.places[i];
    const d = Math.hypot(ac.pos.x - p.x, ac.pos.z - p.z);
    const ok = p.kind === "himal" ? d < 3000 && ac.pos.y < p.y + 2200 : d < 2600 && ac.agl < 1500;
    if (!ok) continue;
    h.visited[i] = true;
    if (p.kind === "himal") {
      h.score.addBonus(HIMAL_FIRST_VISIT, p.name.toUpperCase());
      if (d < 1600 && ac.agl < 450) h.score.addBonus(HIMAL_LOW_PASS, "LOW PASS");
    } else h.score.addBonus(LANDMARK_FIRST_VISIT, p.name.toUpperCase());
    h.audio.chime();
    h.haptic([40, 30, 40]);
    h.events.emit("himal", { id: p.id, name: p.name, height: p.height });
  }
}

export function himalsVisited(visited: boolean[]): number {
  return PLACES.reduce((n, p, i) => n + (p.kind === "himal" && visited[i] ? 1 : 0), 0);
}

function explore(id: ExploreId): ModeModule {
  return {
    id,
    invulnerable: () => id === "free",
    update() { /* no countdowns */ },
    step(h, dt) {
      const ac = h.ac;
      h.score.update(dt, { agl: ac.agl, speedKmh: msToKmh(ac.speed), valley: h.valley, airborne: !ac.onGround });
      visitPlaces(h);
      if (id === "mission" && himalsVisited(h.visited) === HIMALS.length && h.completeTimer < 0) {
        h.completeTimer = 0;
        h.score.addBonus(MISSION_COMPLETE, "MISSION COMPLETE");
      }
      tickComplete(h, dt, 4);
      if (id === "score" && h.runTime >= SCORE_ATTACK_SECONDS) h.finish("timeup");
      // landing: rolled to a stop after having flown
      if (ac.onGround && ac.everAirborne && h.touchedDown && ac.speed < 8) {
        h.landedTimer += dt;
        if (h.landedTimer > 1.2) {
          h.score.addBonus(1500, "SAFE LANDING");
          h.finish("landed");
        }
      } else h.landedTimer = 0;
    },
    hud(h, t) {
      if (id === "score" && (h.state === "playing" || h.state === "paused")) t.timeLeft = Math.max(0, SCORE_ATTACK_SECONDS - h.runTime);
    },
    results() { /* the engine's record already lists the Himals visited */ },
    teardown() { /* nothing of its own */ },
  };
}

export const FREE = explore("free");
export const MISSION = explore("mission");
export const SCORE_ATTACK = explore("score");
