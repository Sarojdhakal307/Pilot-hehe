/** Race: time trial (solo) or a networked race through gates, with countdown and respawns. */
import { DEG, wrap360 } from "../core/math";
import { gateIndexFor, lapFor } from "../race/courses";
import { splitDelta } from "../race/ghost";
import { tickComplete, type ModeModule } from "./types";

export const RACE: ModeModule = {
  id: "race",
  // a racer who has finished, or is only spectating, can't crash
  invulnerable: (h) => !!h.race && (h.race.finishMs !== null || !!h.race.spectating),

  /** Gate tracking, countdown and finish (every frame). */
  update(h) {
    const r = h.race;
    if (!r) return;
    const now = r.clock();
    const c = r.course;
    if (!r.spectating && now < r.startAt) {
      const left = Math.ceil((r.startAt - now) / 1000);
      if (left !== r.countdownShown && left <= 3) {
        r.countdownShown = left;
        h.audio.click();
      }
      return;
    }
    if (!r.goShown) {
      r.goShown = true;
      if (!r.spectating) {
        h.audio.bonus();
        h.events.emit("popup", { text: "GO!", points: 0, kind: "combo" });
      }
      r.lx = h.ac.pos.x; r.ly = h.ac.pos.y; r.lz = h.ac.pos.z; r.lt = now;
    }
    if (h.state !== "playing" || r.finishMs !== null) return;
    const p = h.ac.pos, q = h.ac.quat;
    r.rec?.sample(now - r.startAt, p.x, p.y, p.z, q.x, q.y, q.z, q.w);
    const before = r.tracker.k;
    const passed = r.tracker.advance(r.lx, r.ly, r.lz, r.lt, p.x, p.y, p.z, now);
    r.lx = p.x; r.ly = p.y; r.lz = p.z; r.lt = now;
    for (let i = 0; i < passed; i++) {
      const k = before + i + 1;
      const splitMs = Math.max(0, r.tracker.passTimes[k - 1] - r.startAt);
      const finish = k >= c.total;
      if (finish) {
        r.finishMs = Math.round(splitMs);
        if (r.rec) {
          r.rec.sample(splitMs, p.x, p.y, p.z, q.x, q.y, q.z, q.w);
          r.ghostOut = r.rec.finish(c.def.id, c.laps, r.finishMs, r.tracker.passTimes.slice(0, c.total).map((t) => t - r.startAt));
        }
        h.audio.bonus();
        h.fx.flash = 0.25;
        h.haptic([60, 40, 60, 40, 120]);
      } else {
        h.audio.chime();
        h.haptic(30);
      }
      if (!r.spectating) h.events.emit("gate", { k, total: c.total, splitMs, finish, deltaMs: splitDelta(r.ghost, k, splitMs) });
    }
    // solo: the run ends a moment after the finish line; online it ends when the room's results arrive
    if (r.finishMs !== null && !r.online) h.completeTimer = 0;
  },

  // no flight score, landmarks or landing finish in a race
  step(h, dt) { tickComplete(h, dt, 2.5); },

  hud(h, t) {
    const r = h.race;
    if (!r) return;
    const rt = h.raceTm, c = r.course, ac = h.ac;
    const now = r.clock();
    const k = r.tracker.k;
    rt.k = k;
    rt.lap = lapFor(c, Math.max(1, k));
    rt.respawnIn = r.respawnIn;
    rt.countdown = Math.max(0, (r.startAt - now) / 1000);
    rt.online = r.online;
    rt.phase = r.spectating ? "spectating" : r.finishMs !== null ? "finished" : now < r.startAt ? "countdown" : "racing";
    rt.timeMs = r.finishMs ?? Math.max(0, now - r.startAt);
    if (k < c.total) {
      const g = c.gates[gateIndexFor(c, k)];
      rt.gateDist = Math.hypot(g.x - ac.pos.x, g.y - ac.pos.y, g.z - ac.pos.z);
      rt.gateBearing = wrap360(Math.atan2(g.x - ac.pos.x, -(g.z - ac.pos.z)) / DEG);
      rt.gateDy = g.y - ac.pos.y;
    } else rt.gateDist = 0;
    const net = h.net;
    if (r.online && net?.room) {
      rt.position = net.players.get(net.slot)?.rank ?? 0;
      rt.racers = net.room.players.filter((p) => !p.spectating).length;
    } else { rt.position = 0; rt.racers = 1; }
    t.race = rt;
  },

  results(h, rec) {
    rec.himals = [];
    delete rec.places;
    delete rec.landingSink;
    const r = h.race;
    if (!r) return;
    rec.race = {
      course: r.course.def.id, laps: r.course.laps, timeMs: r.finishMs, gates: r.tracker.k, total: r.course.total, online: r.online,
      clean: r.finishMs !== null && r.clean,
    };
    rec.score = 0;
    if (r.finishMs !== null) rec.duration = Math.round(r.finishMs / 1000);
  },

  teardown(h) { h.clearRace(); },
};
