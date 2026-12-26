// Sky Trials session: race gates with a trial each, judged as you cross; a par time.
import { COURSES, buildCourse, gateIndexFor, GATE_HIT_RADIUS } from "../race/courses";
import { TRIAL_NAME, TRIAL_ROUTES, fitTrials, judgePass, scoreTrials, trialHow, trialsFor, type TrialsTally } from "./trials";
import type { ChallengeSession, SessionFactory } from "./session";

/** Par for a course: its length at 720 km/h plus time for the slow gates and turns. */
export const trialsPar = (length: number) => length / 200 + 10;

export const trialsSession: SessionFactory = (c, variant, d) => {
  const course = buildCourse(COURSES[TRIAL_ROUTES[variant] ?? "phewa"], c.hf, 1);
  const trials = fitTrials(trialsFor(course.total, d), Array.from({ length: course.total }, (_, k) => course.gates[gateIndexFor(course, k)].y), c.ac.spec);
  const par = trialsPar(course.length);
  const tally: TrialsTally = { passes: trials.map(() => null), time: null };
  let k = 0, px = course.start.x, py = course.start.y, pz = course.start.z, primed = false;
  let call = "", callTone: "good" | "warn" = "good", callT = 0;
  c.setCourse(course);
  c.setNextGate(0);
  const target = () => {
    const g = course.gates[gateIndexFor(course, Math.min(k, course.total - 1))];
    c.setTarget({ x: g.x, y: g.y, z: g.z });
  };
  target();

  const s: ChallengeSession = {
    start: { x: course.start.x, y: course.start.y, z: course.start.z, heading: course.start.heading, speed: 200, throttle: 0.8 },
    hint: `${trials.length} gates. Each gate has a trial: the panel says what it wants as you come up to it.`,
    step(c, dt) {
      const ac = c.ac;
      callT -= dt;
      if (!primed) { px = ac.pos.x; py = ac.pos.y; pz = ac.pos.z; primed = true; return; }
      const g = course.gates[gateIndexFor(course, k)];
      // crossed the gate plane forwards this frame, inside the ring?
      const da = (px - g.x) * g.nx + (pz - g.z) * g.nz, db = (ac.pos.x - g.x) * g.nx + (ac.pos.z - g.z) * g.nz;
      if (da < 0 && db >= 0) {
        const f = da / (da - db);
        const ox = px + (ac.pos.x - px) * f - g.x, oy = py + (ac.pos.y - py) * f - g.y, oz = pz + (ac.pos.z - pz) * f - g.z;
        const off = Math.hypot(ox, oy, oz);
        if (off <= GATE_HIT_RADIUS) {
          const tr = trials[k];
          const q = judgePass(tr, { speed: ac.speed * 3.6, gearDown: ac.gearDown && ac.gearT > 0.9, roll: ac.rollDeg(), pitch: ac.pitchDeg(), offset: off });
          tally.passes[k] = q;
          if (tr.kind === "free") { call = "GATE"; callTone = "good"; c.audio.bonus(); }
          else if (q > 0) { call = `${TRIAL_NAME[tr.kind].toUpperCase()} ✓ ${Math.round(q * 100)}%`; callTone = "good"; c.audio.bonus(); c.popup(`${TRIAL_NAME[tr.kind]} ✓`, "bonus"); }
          else { call = `${TRIAL_NAME[tr.kind].toUpperCase()} ✗`; callTone = "warn"; c.popup(`${TRIAL_NAME[tr.kind]} missed`, "warn"); }
          callT = 2.5;
          k++;
          c.setNextGate(k);
          if (k >= course.total) { tally.time = c.runTime; return { fail: null }; }
          target();
        }
      }
      px = ac.pos.x; py = ac.pos.y; pz = ac.pos.z;
    },
    timeUp: () => "timeup",
    quit: () => "quit",
    hud(c, tm) {
      const tr = trials[Math.min(k, trials.length - 1)];
      tm.big = k >= course.total ? "Course complete" : `${TRIAL_NAME[tr.kind]}`;
      tm.line = k >= course.total ? "" : trialHow(tr, false);
      tm.progress = `Gate ${Math.min(k + 1, course.total)}/${course.total}`;
      if (callT > 0) { tm.cue = call; tm.cueTone = callTone; } else { tm.cue = ""; tm.cueTone = "info"; }
      const t = c.runTime, fmt = (v: number) => `${Math.floor(v / 60)}:${Math.floor(v % 60).toString().padStart(2, "0")}`;
      tm.status = `TIME ${fmt(t)} · PAR ${fmt(par)} · ${Math.round(c.ac.speed * 3.6)} KM/H`;
      tm.statusTone = t <= par ? "good" : "warn";
      tm.marker = k < course.total;
    },
    result() {
      const sc = scoreTrials(trials, tally, par);
      const met = trials.filter((t, i) => t.kind !== "free" && (tally.passes[i] ?? 0) > 0).length;
      const of = trials.filter((t) => t.kind !== "free").length;
      return {
        score: sc.total, parts: sc.parts,
        stats: [
          { label: "Gates", value: `${tally.passes.filter((p) => p !== null).length}/${trials.length}` },
          { label: "Trials met", value: `${met}/${of}` },
          { label: "Time", value: tally.time !== null ? `${tally.time.toFixed(1)} s` : "—" },
          { label: "Par", value: `${Math.round(par)} s` },
        ],
      };
    },
    dispose(c) {
      c.setCourse(null);
      c.setTarget(null);
    },
  };
  return s;
};
