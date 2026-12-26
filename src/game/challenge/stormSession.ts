// Extreme Weather Survival session: fly the checkpoints through the storm; storm cells throw
// lightning at the jet, the air is rough everywhere and worse in the cells.
import * as THREE from "three";
import { CELL_GUST, STRIKE_GAP, cellDepth, planStorm, scoreStorm, strikeChance, type StormTally } from "./storm";
import type { ChallengeSession, SessionFactory } from "./session";

/** Cloud puffs per storm cell, in one instanced draw for all cells. */
const PUFFS = 16;
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _c = new THREE.Color();
const CLOUD = new THREE.Color(0x3b424c), CLOUD_TOP = new THREE.Color(0x6a727d), LIT = new THREE.Color(0xe8ecff);

/** A small seeded generator, so each attempt's lightning is its own but the session stays testable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const stormSession: SessionFactory = (c, variant, d) => {
  const plan = planStorm(c.hf, variant, d);
  const { level: lv, checks, cells, start, par } = plan;
  const rand = rng(Math.floor(Math.random() * 2 ** 31));
  const tally: StormTally = { checks: 0, total: checks.length, damage: 0, strikes: 0, time: null };
  let k = 0, gustT = rand() * 100, depth = 0, gap = 0, litCell = -1, litT = 0, nextAmbient = 3 + rand() * 4;
  let call = "", callTone: "good" | "warn" | "info" = "good", callT = 0;
  let thunderAt = -1, thunderK = 0;

  // visuals: dark cloud towers over each cell, lit from inside when lightning strikes there
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, cells.length * PUFFS));
  mesh.frustumCulled = false;
  const bases = cells.map((cl) => {
    let g = -Infinity;
    for (let a = 0; a < 6; a++) g = Math.max(g, c.hf.heightAt(cl.x + Math.sin(a) * cl.r * 0.6, cl.z + Math.cos(a) * cl.r * 0.6));
    return Math.max(g, c.hf.heightAt(cl.x, cl.z));
  });
  const puffs = (time: number) => {
    for (let i = 0; i < cells.length; i++) {
      const cl = cells[i];
      for (let j = 0; j < PUFFS; j++) {
        const u = j / (PUFFS - 1), a = j * 2.4 + time * 0.03 * (1 + (j % 3));
        const ring = cl.r * (0.25 + 0.45 * ((j * 7) % 5) / 4);
        _p.set(cl.x + Math.sin(a) * ring, bases[i] + 150 + u * 2600, cl.z + Math.cos(a) * ring);
        _s.setScalar(cl.r * (0.55 + 0.35 * Math.sin(u * Math.PI)));
        _m.compose(_p, _q, _s);
        mesh.setMatrixAt(i * PUFFS + j, _m);
        _c.copy(CLOUD).lerp(CLOUD_TOP, u);
        if (i === litCell && litT > 0) _c.lerp(LIT, Math.min(1, litT * 3));
        mesh.setColorAt(i * PUFFS + j, _c);
      }
    }
    mesh.count = cells.length * PUFFS;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  puffs(c.time);
  c.group.add(mesh);
  c.setHoops(checks);
  c.setNextHoop(0);

  const aim = () => { const ck = checks[Math.min(k, checks.length - 1)]; c.setTarget({ x: ck.x, y: ck.y, z: ck.z }); };
  aim();

  const strike = (cellIdx: number, near: boolean) => {
    litCell = cellIdx; litT = 0.5;
    if (near) {
      c.fx.flash = Math.max(c.fx.flash, 0.85);
      c.audio.thunder(1);
      c.haptic([60, 30, 120]);
    } else {
      c.fx.flash = Math.max(c.fx.flash, 0.18);
      thunderAt = c.runTime + 1 + rand() * 2.5; thunderK = 0.35 + rand() * 0.3; // the rumble comes after the flash
    }
  };

  const s: ChallengeSession = {
    start: { ...start, speed: 175, throttle: 0.7 },
    hint: `${checks.length} checkpoints through the storm. Go round the dark storm cells: lightning there damages the jet.`,
    frame(c, dt) {
      litT = Math.max(0, litT - dt);
      puffs(c.time);
      // the weather: the level's background, rougher and thicker the deeper into a cell
      const w = c.weather;
      w.fog = Math.min(0.85, lv.fog + depth * 0.45);
      w.snow = Math.min(1, lv.snow + depth * 0.3);
      w.turbulence = Math.min(1, lv.turbulence + depth * 0.6);
      if (thunderAt > 0 && c.runTime >= thunderAt) { c.audio.thunder(thunderK); thunderAt = -1; }
    },
    step(c, dt) {
      const ac = c.ac;
      callT -= dt;
      // depth into the nearest cell
      let deep = 0, deepI = -1;
      for (let i = 0; i < cells.length; i++) {
        const dd = cellDepth(Math.hypot(ac.pos.x - cells[i].x, ac.pos.z - cells[i].z), cells[i].r);
        if (dd > deep) { deep = dd; deepI = i; }
      }
      depth += (deep - depth) * Math.min(1, dt * 1.5);

      // gusts: slow sine pairs per axis, stronger in a cell
      if (!ac.onGround) {
        gustT += dt;
        const t = gustT, g = lv.gust * (1 + (CELL_GUST - 1) * depth);
        ac.vel.x += g * (Math.sin(t * 0.63) + 0.6 * Math.sin(t * 1.71 + 1.3)) * 0.62 * dt;
        ac.vel.z += g * (Math.sin(t * 0.52 + 2.1) + 0.6 * Math.sin(t * 1.37 + 0.4)) * 0.62 * dt;
        ac.vel.y += g * (Math.sin(t * 0.81 + 0.7) + 0.5 * Math.sin(t * 2.3)) * 0.45 * dt;
      }

      // lightning: strikes the jet in a cell (more often deeper in), distant flashes elsewhere
      gap -= dt;
      if (deepI >= 0 && gap <= 0 && rand() < strikeChance(lv, deep, dt)) {
        gap = STRIKE_GAP;
        tally.strikes++;
        tally.damage = Math.min(100, tally.damage + lv.strikeDamage);
        strike(deepI, true);
        c.popup(`LIGHTNING STRIKE · ${Math.round(100 - tally.damage)}% AIRFRAME`, "warn");
        call = "STRUCK BY LIGHTNING"; callTone = "warn"; callT = 2;
        if (tally.damage >= 100) return { fail: "storm" };
      }
      nextAmbient -= dt;
      if (nextAmbient <= 0 && cells.length) { strike(Math.floor(rand() * cells.length), false); nextAmbient = 4 + rand() * 7; }

      // checkpoints, in order
      const ck = checks[k];
      if (Math.hypot(ac.pos.x - ck.x, ac.pos.y - ck.y, ac.pos.z - ck.z) <= lv.reach) {
        tally.checks++;
        k++;
        c.setNextHoop(k);
        c.audio.bonus();
        if (k >= checks.length) { tally.time = c.runTime; c.popup("Out of the storm", "himal"); return { fail: null }; }
        c.popup(`${ck.name} ✓`, "bonus");
        call = `CHECKPOINT ${k}/${checks.length}`; callTone = "good"; callT = 2;
        aim();
      }
    },
    timeUp: () => "timeup",
    quit: () => "quit",
    hud(c, tm) {
      const ac = c.ac, ck = checks[Math.min(k, checks.length - 1)];
      const dist = Math.hypot(ac.pos.x - ck.x, ac.pos.z - ck.z);
      tm.big = k >= checks.length ? "Clear of the storm" : `Checkpoint: ${ck.name}`;
      tm.line = k >= checks.length ? "" : `Within ${lv.reach} m · ${Math.round(dist / 100) / 10} km · ${ck.y > ac.pos.y + 60 ? "climb" : ck.y < ac.pos.y - 60 ? "descend" : "level"} to ${Math.round(ck.y).toLocaleString()} m`;
      tm.progress = `${tally.checks}/${tally.total}`;
      if (callT > 0) { tm.cue = call; tm.cueTone = callTone; }
      else if (depth > 0.15) { tm.cue = "STORM CELL · GET OUT"; tm.cueTone = "warn"; }
      else { tm.cue = ""; tm.cueTone = "info"; }
      const fmt = (v: number) => `${Math.floor(v / 60)}:${Math.floor(v % 60).toString().padStart(2, "0")}`;
      tm.status = `AIRFRAME ${Math.round(100 - tally.damage)}% · ${Math.round(ac.speed * 3.6)} KM/H · PAR ${fmt(par)}`;
      tm.statusTone = tally.damage >= 60 ? "warn" : tally.damage > 0 ? "info" : "good";
      tm.marker = k < checks.length;
    },
    result() {
      const sc = scoreStorm(tally, par);
      return {
        score: sc.total, parts: sc.parts,
        stats: [
          { label: "Checkpoints", value: `${tally.checks}/${tally.total}` },
          { label: "Lightning strikes", value: String(tally.strikes) },
          { label: "Time", value: tally.time !== null ? `${tally.time.toFixed(1)} s` : "—" },
          { label: "Par", value: `${Math.round(par)} s` },
        ],
      };
    },
    dispose(c) {
      c.group.remove(mesh);
      mesh.dispose(); geo.dispose(); mat.dispose();
      c.setHoops(null);
      c.setTarget(null);
    },
  };
  return s;
};
