// Aerobatic Airshow session: the show box over a venue, the judge fed every frame, the HUD calls.
import { AIRSHOW_LEVEL, AirshowJudge, MANEUVER_NAME, VENUES, scoreAirshow, type ManeuverId } from "./airshow";
import { CHALLENGES } from "./defs";
import { groundMax, type ChallengeSession, type SessionFactory } from "./session";

const HOW: Record<ManeuverId, string> = {
  roll: "Full stick sideways, nothing else",
  loop: "Wings level, full back stick",
  knife: "Bank 90° and hold it",
  inverted: "Roll upside down, push to hold height",
  immelmann: "Half a loop up, half a roll at the top",
  splits: "Roll inverted, pull through half a loop",
};

export const airshowSession: SessionFactory = (c, variant, d) => {
  const venue = VENUES[variant] ?? VENUES.phewa;
  const lv = AIRSHOW_LEVEL[d];
  const limit = CHALLENGES.airshow.levels[d].timeLimit;
  const place = c.places.find((p) => p.id === venue.place) ?? c.places[0];
  const cx = place.x + venue.dx, cz = place.z + venue.dz;
  const showAlt = groundMax(c.hf, cx, cz, lv.box + 1200) + venue.showHeight;
  // run in from the south, high enough for everything on the way
  const sx = cx, sz = cz + 4500;
  let sy = showAlt;
  for (let s = 0; s <= 4500; s += 300) sy = Math.max(sy, groundMax(c.hf, sx, sz - s, 500) + 400);
  const judge = new AirshowJudge(d);
  judge.cx = cx;
  judge.cz = cz;
  let floorBreaks = 0, belowFloor = false, call = "", callTone: "good" | "warn" | "info" = "info", callT = 0, rejectT = 0;
  c.setTarget({ x: cx, y: showAlt, z: cz });

  const s: ChallengeSession = {
    start: { x: sx, y: sy, z: sz, heading: 0, speed: 235, throttle: 0.85 },
    hint: d === "cadet"
      ? "Fly to the show centre and fly the four manoeuvres in any order."
      : `Fly to the show centre. First up: the ${MANEUVER_NAME[judge.next()!].toLowerCase()}.`,
    step(c, dt) {
      const ac = c.ac;
      callT -= dt;
      rejectT -= dt;
      const e = judge.feed({
        pitchRate: ac.rates.x, rollRate: ac.rates.z, roll: ac.rollDeg(), pitch: ac.pitchDeg(), heading: ac.headingDeg(),
        alt: ac.pos.y, x: ac.pos.x, z: ac.pos.z,
      }, dt);
      if (e) {
        const name = MANEUVER_NAME[e.m.id];
        if (e.counted) {
          const pct = Math.round(e.m.quality * 100);
          call = `${name.toUpperCase()} · ${pct}%${e.m.inBox ? "" : " · OUTSIDE BOX"}`;
          callTone = e.m.inBox ? "good" : "warn";
          callT = 2.8;
          c.popup(`${name} · ${pct}%`, "bonus");
          c.audio.bonus();
          c.haptic(30);
        } else if (rejectT <= 0) {
          call = `${name.toUpperCase()} · ${e.reason?.toUpperCase() ?? ""}`;
          callTone = "warn";
          callT = 2.2;
          rejectT = 3;
        }
      }
      // the show floor: each dip below it costs points
      if (ac.agl < lv.floor && !ac.onGround) {
        if (!belowFloor) {
          belowFloor = true;
          floorBreaks++;
          c.popup("BELOW THE SHOW FLOOR", "warn");
          c.haptic([40, 30, 40]);
        }
      } else if (ac.agl > lv.floor + 40) belowFloor = false;
      if (judge.complete) return { fail: null };
    },
    timeUp: () => (judge.flown.size > 0 ? null : "timeup"),
    quit: () => (judge.flown.size > 0 ? null : "quit"),
    hud(c, tm) {
      const ac = c.ac;
      const next = judge.next();
      const left = judge.seq.filter((id) => !judge.flown.has(id));
      tm.big = judge.complete ? "Show complete" : next ? MANEUVER_NAME[next] : "Any manoeuvre";
      tm.line = judge.complete ? "" : next ? HOW[next] : left.map((id) => MANEUVER_NAME[id]).join(" · ");
      tm.progress = `${judge.flown.size}/${judge.seq.length}`;
      const dist = Math.hypot(ac.pos.x - cx, ac.pos.z - cz);
      const inBox = dist <= lv.box;
      if (callT > 0) { tm.cue = call; tm.cueTone = callTone; }
      else if (belowFloor) { tm.cue = "▲ ABOVE THE FLOOR"; tm.cueTone = "warn"; }
      else if (!inBox) { tm.cue = "BACK TO THE BOX"; tm.cueTone = "info"; }
      else { tm.cue = ""; tm.cueTone = "info"; }
      tm.status = `BOX ${(dist / 1000).toFixed(1)} / ${(lv.box / 1000).toFixed(1)} KM · FLOOR ${lv.floor} M`;
      tm.statusTone = inBox && !belowFloor ? "good" : "warn";
      tm.marker = !inBox || dist > lv.box * 0.6;
    },
    result(_c, fail, timeLeft) {
      const sc = scoreAirshow(judge, fail ? 0 : timeLeft, limit, floorBreaks);
      const fl = [...judge.flown.values()];
      const avg = fl.length ? fl.reduce((a, m) => a + m.quality, 0) / fl.length : 0;
      return {
        score: sc.total, parts: sc.parts,
        stats: [
          { label: "Manoeuvres", value: `${judge.flown.size}/${judge.seq.length}` },
          { label: "Average quality", value: fl.length ? `${Math.round(avg * 100)}%` : "—" },
          { label: "In the box", value: fl.length ? `${fl.filter((m) => m.inBox).length}/${fl.length}` : "—" },
          { label: "Below the floor", value: String(floorBreaks) },
        ],
      };
    },
    dispose(c) {
      c.setTarget(null);
    },
  };
  return s;
};
