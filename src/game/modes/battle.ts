/** Strike (co-op against AI waves) and Dogfight (free-for-all): arena spawn, countdown, weapons. */
import type { BattleKind } from "../combat/controller";
import { tickComplete, type ModeModule } from "./types";

function battle(id: BattleKind): ModeModule {
  return {
    id,
    invulnerable: () => false,
    /** Countdown beeps and the GO call. */
    update(h) {
      const b = h.battle;
      if (!b) return;
      const now = b.clock();
      if (now < b.startAt) {
        const left = Math.ceil((b.startAt - now) / 1000);
        if (left !== b.countdownShown && left <= 3) {
          b.countdownShown = left;
          h.audio.click();
        }
        return;
      }
      if (!b.goShown) {
        b.goShown = true;
        h.audio.bonus();
        h.events.emit("popup", { text: b.mode === "combat" ? "FIGHTS ON" : "FIGHT!", points: 0, kind: "combo" });
      }
    },
    // no flight score or landing finish in a fight; every landmark counts as visited
    step(h, dt) { tickComplete(h, dt, 4); },
    hud() { /* the combat controller fills its own HUD block */ },
    results() { /* battles end with the room's results, not a flight record */ },
    teardown(h) { h.clearBattle(); },
  };
}

export const STRIKE = battle("combat");
export const DOGFIGHT = battle("dogfight");
