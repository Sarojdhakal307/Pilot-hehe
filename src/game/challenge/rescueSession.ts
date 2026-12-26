// Search & Rescue session: smoke columns mark survivors; find each with a low, slow pass, then
// land back at the base runway and stop on it.
import * as THREE from "three";
import { pathMarks, runwayCoords, withFlaps } from "../landing/landing";
import { findsSurvivor, planRescue, scoreRescue, type RescueSite, type RescueTally } from "./rescue";
import type { ChallengeSession, SessionFactory } from "./session";

const FLARE = 0xff5a2a;
/** Puffs per smoke column: they rise, spread and fade (lighter) on a loop. */
const PUFFS = 9, RISE = 1100, LOOP = 30;
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
const SMOKE_LOW = new THREE.Color(0x6f7680), SMOKE_HIGH = new THREE.Color(0xd8dde2), FOUND_LOW = new THREE.Color(0x3fae66), FOUND_HIGH = new THREE.Color(0xbdf0cc);

export const rescueSession: SessionFactory = (c, variant, d) => {
  const plan = planRescue(c.hf, c.runways, variant, d, c.ac.spec);
  const { area, level: lv, sites, approach, frame, start, par } = plan;
  const baseSpec = c.ac.spec, flapSpec = withFlaps(baseSpec);
  const tally: RescueTally = { found: 0, total: sites.length, time: null, sink: null };

  // visuals: smoke puffs for every site in one instanced draw, and a flare at each site
  const smokeGeo = new THREE.IcosahedronGeometry(1, 1);
  const smokeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.38, depthWrite: false });
  const smoke = new THREE.InstancedMesh(smokeGeo, smokeMat, sites.length * PUFFS);
  smoke.frustumCulled = false;
  const flareGeo = new THREE.SphereGeometry(9, 10, 8);
  const flareMat = new THREE.MeshBasicMaterial({ color: FLARE });
  const flares = sites.map((s) => {
    const flare = new THREE.Mesh(flareGeo, flareMat);
    flare.position.set(s.x, s.ground + 6, s.z);
    c.group.add(flare);
    return flare;
  });
  c.group.add(smoke);
  const puffs = (time: number) => {
    for (let i = 0; i < sites.length; i++) {
      const st = sites[i];
      for (let k = 0; k < PUFFS; k++) {
        const u = (time / LOOP + k / PUFFS + i * 0.13) % 1; // 0 at the ground, 1 at the top
        const r = 40 + 190 * u;
        _p.set(st.x + Math.sin(u * 5 + i) * 60 + u * 160, st.ground + 20 + u * RISE, st.z + Math.cos(u * 4 + k) * 50);
        _s.setScalar(r * Math.min(1, u * 8));
        _m.compose(_p, _q, _s);
        smoke.setMatrixAt(i * PUFFS + k, _m);
        _c.copy(st.found ? FOUND_LOW : SMOKE_LOW).lerp(st.found ? FOUND_HIGH : SMOKE_HIGH, u);
        smoke.setColorAt(i * PUFFS + k, _c);
      }
    }
    smoke.instanceMatrix.needsUpdate = true;
    if (smoke.instanceColor) smoke.instanceColor.needsUpdate = true;
  };
  puffs(c.time);

  let homing = false, hoopsSet = false, nextHoop = 0, hoops: ReturnType<typeof pathMarks> = [];
  let touched = false, stopT = 0, px = start.x, pz = start.z;
  let call = "", callTone: "good" | "warn" | "info" = "good", callT = 0;
  let near: RescueSite | null = null, nearDist = 0;

  const nearest = (x: number, z: number) => {
    let best: RescueSite | null = null, bd = Infinity;
    for (const s of sites) if (!s.found) { const dd = Math.hypot(s.x - x, s.z - z); if (dd < bd) { bd = dd; best = s; } }
    return { site: best, dist: bd };
  };
  const goHome = () => {
    homing = true;
    if (d !== "ace" && !hoopsSet) {
      hoops = pathMarks(approach, frame, 420, 250);
      c.setHoops(hoops);
      hoopsSet = true;
    }
  };

  const s: ChallengeSession = {
    start: { ...start, speed: 170, throttle: 0.6 },
    hint: `${sites.length} survivors: fly low and slow past each smoke column to find them, then land back at ${area.base === "lukla" ? "Lukla" : "Kathmandu"}.`,
    frame(c) {
      puffs(c.time);
      for (let i = 0; i < flares.length; i++) flares[i].visible = !sites[i].found && Math.sin(c.time * 9 + i) > -0.4;
    },
    step(c, dt) {
      const ac = c.ac;
      callT -= dt;
      // landing flaps come down with the gear
      ac.spec = ac.gearT > 0.98 ? flapSpec : baseSpec;

      const n = nearest(ac.pos.x, ac.pos.z);
      near = n.site; nearDist = n.dist;
      if (near) {
        const kmh = ac.speed * 3.6, above = ac.pos.y - near.ground;
        if (findsSurvivor(lv, nearDist, above, kmh, near.speed)) {
          near.found = true;
          tally.found++;
          c.audio.bonus();
          c.haptic(40);
          c.popup(`${near.name}: survivor found`, "bonus");
          call = `FOUND ${tally.found}/${tally.total}`; callTone = "good"; callT = 2.5;
          if (tally.found === tally.total) { goHome(); c.popup("All found: return to base", "himal"); }
        } else if (nearDist <= lv.radius * 1.6 && callT <= 0) {
          call = above > lv.agl ? `LOWER · ${Math.round(above)} M OVER THE SITE` : kmh > near.speed ? `SLOWER · UNDER ${near.speed} KM/H` : "CLOSER";
          callTone = "warn"; callT = 0.4;
        }
      }

      // approach hoops: a hoop is behind once the jet crosses its plane forwards near it (the jet
      // comes home from any side, so being beyond the plane somewhere else does not count); a
      // later hoop flown through moves past the ones missed before it
      for (let j = nextHoop; hoopsSet && j < Math.min(hoops.length, nextHoop + 4); j++) {
        const o = hoops[j];
        const a = (px - o.x) * o.nx + (pz - o.z) * o.nz, b = (ac.pos.x - o.x) * o.nx + (ac.pos.z - o.z) * o.nz;
        if (a <= 0 && b > 0 && Math.hypot(ac.pos.x - o.x, ac.pos.z - o.z) < 700) { nextHoop = j + 1; c.setNextHoop(nextHoop); break; }
      }
      px = ac.pos.x; pz = ac.pos.z;

      const rc = runwayCoords(frame, ac.pos.x, ac.pos.z);
      const onRunway = rc.along > -15 && rc.along < frame.length + 10 && Math.abs(rc.side) < frame.width / 2 + 3;
      if (ac.onGround) {
        if (!touched && onRunway) { touched = true; tally.sink = c.lastSink; c.popup(`TOUCHDOWN · ${c.lastSink.toFixed(1)} m/s`, c.lastSink < 1.5 ? "bonus" : "warn"); }
        if (ac.speed < 2) {
          stopT += dt;
          if (stopT > 0.8) {
            if (!onRunway) return { fail: "offbase" };
            tally.time = c.runTime;
            if (tally.sink === null) tally.sink = c.lastSink;
            return { fail: null };
          }
        } else stopT = 0;
        if (touched && !onRunway && ac.speed > 2) return { fail: "offbase" };
      } else {
        stopT = 0;
        if (touched && ac.agl > 40) { touched = false; tally.sink = null; }
      }
    },
    timeUp: () => "timeup",
    quit: () => "quit",
    hud(c, tm) {
      const ac = c.ac;
      tm.progress = `${tally.found}/${tally.total} found`;
      if (!homing && near) {
        tm.big = `Search: ${near.name}`;
        tm.line = `Pass within ${lv.radius} m, under ${lv.agl} m above the site and ${near.speed} km/h`;
        c.setTarget({ x: near.x, y: near.ground + 150, z: near.z });
        tm.marker = nearDist > 600;
      } else {
        tm.big = touched ? "Stop on the runway" : `Return to ${area.base === "lukla" ? "Lukla" : "Kathmandu"}`;
        tm.line = homing && tally.found < tally.total ? "" : hoopsSet ? "Follow the hoops, gear down, land and stop" : "Gear down, land on the runway and stop";
        const h = hoopsSet && nextHoop < hoops.length ? hoops[nextHoop] : { x: frame.tx + frame.dx * approach.aim, y: frame.level, z: frame.tz + frame.dz * approach.aim };
        c.setTarget({ x: h.x, y: h.y, z: h.z });
        tm.marker = !touched;
      }
      if (callT > 0) { tm.cue = call; tm.cueTone = callTone; } else { tm.cue = ""; tm.cueTone = "info"; }
      const fmt = (v: number) => `${Math.floor(v / 60)}:${Math.floor(v % 60).toString().padStart(2, "0")}`;
      const above = near ? Math.round(ac.pos.y - near.ground) : Math.round(ac.agl);
      tm.status = `${homing || !near || nearDist > 2000 ? `AGL ${Math.round(ac.agl)} M` : `${above} M OVER SITE`} · ${Math.round(ac.speed * 3.6)} KM/H · PAR ${fmt(par)}`;
      tm.statusTone = c.runTime <= par ? "good" : "warn";
    },
    result() {
      const sc = scoreRescue(tally, par);
      return {
        score: sc.total, parts: sc.parts,
        stats: [
          { label: "Survivors found", value: `${tally.found}/${tally.total}` },
          { label: "Touchdown", value: tally.sink !== null ? `${tally.sink.toFixed(1)} m/s` : "—" },
          { label: "Time", value: tally.time !== null ? `${tally.time.toFixed(1)} s` : "—" },
          { label: "Par", value: `${Math.round(par)} s` },
        ],
      };
    },
    dispose(c) {
      c.group.remove(smoke, ...flares);
      smoke.dispose(); smokeGeo.dispose(); smokeMat.dispose(); flareGeo.dispose(); flareMat.dispose();
      c.setHoops(null);
      c.setTarget(null);
      c.ac.spec = baseSpec;
    },
  };
  return s;
};
