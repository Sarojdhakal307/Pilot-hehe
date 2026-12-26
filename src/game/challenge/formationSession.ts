// Formation Challenge session: an AI lead flies its route; the player holds the called slot.
import * as THREE from "three";
import { JetModel } from "../aircraft/jetModel";
import {
  CALL_ORDER, FORMATION_LEVEL, FORMATION_TRACKS, SLOT_NAME, buildRoute, leadPose, positionQuality, scoreFormation, slotError, slotPoint,
  type FormationTally, type LeadPose, type SlotId,
} from "./formation";
import type { ChallengeSession, SessionFactory } from "./session";

const _e = new THREE.Euler();
const SURGE_W = 0.07;

export const formationSession: SessionFactory = (c, variant, d) => {
  const lv = FORMATION_LEVEL[d];
  const route = buildRoute(FORMATION_TRACKS[variant] ?? FORMATION_TRACKS.phewa, c.hf);
  const lead = new JetModel({ aircraft: "fighter", skin: "himal", flag: false });
  lead.setDetail(1);
  c.group.add(lead.group);
  const pose: LeadPose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0 };
  const slotP = { x: 0, y: 0, z: 0 };
  /** Distance flown by the lead at time t, and its speed. */
  const sAt = (t: number) => lv.speed * t + (lv.surge / SURGE_W) * (1 - Math.cos(SURGE_W * t));
  const vAt = (t: number) => lv.speed + lv.surge * Math.sin(SURGE_W * t);
  let slot: SlotId = "right", nextCall = lv.callEvery, callIdx = 0, grace = 0;
  let farT = 0, broke = false, near = false;
  let err: [number, number, number] = [0, 0, 0], dist = 0, leadDist = 0;
  const tally: FormationTally = { time: 0, quality: 0, inPos: 0, breakaways: 0, nearMisses: 0 };

  leadPose(route, 0, lv.speed, pose);
  slotPoint(pose, slot, slotP);

  const place = (t: number) => {
    leadPose(route, sAt(t), vAt(t), pose);
    lead.group.position.set(pose.x, pose.y, pose.z);
    _e.set(pose.pitch, -pose.heading, -pose.bank, "YXZ");
    lead.group.quaternion.setFromEuler(_e);
    lead.update({ aileron: 0, elevator: 0, rudder: 0 }, 0, 0.7, false, c.time, 0);
  };
  place(0);

  const s: ChallengeSession = {
    start: { x: slotP.x, y: slotP.y, z: slotP.z, heading: pose.heading, speed: lv.speed, throttle: 0.45 },
    hint: d === "cadet" ? "You start on the lead's right wing. Match its speed and hold the position." : "Hold the slot the lead calls. It will call changes as you go.",
    frame(c) {
      place(Math.max(0, c.runTime - c.renderLag));
    },
    step(c, dt) {
      if (sAt(c.runTime) >= route.length) return { fail: null };
      slotPoint(pose, slot, slotP);
      const ac = c.ac;
      err = slotError(pose, slotP, ac.pos.x, ac.pos.y, ac.pos.z);
      dist = Math.hypot(err[0], err[1], err[2]);
      leadDist = Math.hypot(ac.pos.x - pose.x, ac.pos.y - pose.y, ac.pos.z - pose.z);
      // slot changes on the call (a few seconds to move across)
      if (lv.callEvery > 0 && c.runTime >= nextCall) {
        nextCall += lv.callEvery;
        callIdx = (callIdx + 1) % CALL_ORDER.length;
        const nx = CALL_ORDER[callIdx] === slot ? CALL_ORDER[(callIdx + 1) % CALL_ORDER.length] : CALL_ORDER[callIdx];
        slot = nx;
        grace = 8;
        c.popup(`MOVE TO ${SLOT_NAME[slot].toUpperCase()}`, "combo");
        c.audio.click();
      }
      if (grace > 0) grace -= dt;
      else {
        const q = positionQuality(dist, lv.tol);
        tally.time += dt;
        tally.quality += q * dt;
        if (dist <= lv.tol) tally.inPos += dt;
      }
      if (leadDist < 9) { c.haptic([80, 40, 80]); return { fail: "collision" }; }
      if (leadDist < 16) { if (!near) { near = true; tally.nearMisses++; c.popup("TOO CLOSE", "warn"); } }
      else if (leadDist > 25) near = false;
      if (dist > 400) {
        if (!broke) { broke = true; tally.breakaways++; c.popup("OUT OF FORMATION", "warn"); }
        farT += dt;
        if (dist > 2000 && farT > 6) return { fail: "lost" };
      } else if (dist < 150) { broke = false; farT = 0; }
    },
    timeUp: () => "timeup",
    quit: () => "quit",
    hud(c, tm) {
      const pct = tally.time > 0 ? Math.round((tally.inPos / tally.time) * 100) : 100;
      tm.big = SLOT_NAME[slot];
      const leadKmh = Math.round(vAt(c.runTime) * 3.6), mine = Math.round(c.ac.speed * 3.6);
      tm.line = `Lead ${leadKmh} km/h · you ${mine}`;
      tm.progress = `${Math.min(100, Math.round((sAt(c.runTime) / route.length) * 100))}%`;
      const [ahead, right, up] = err;
      const big = Math.max(Math.abs(ahead), Math.abs(right), Math.abs(up));
      if (grace > 0) { tm.cue = `MOVE TO ${SLOT_NAME[slot].toUpperCase()}`; tm.cueTone = "info"; }
      else if (dist <= lv.tol) { tm.cue = "IN POSITION"; tm.cueTone = "good"; }
      else if (big === Math.abs(ahead)) { tm.cue = ahead > 0 ? "▼ DROP BACK" : "▲ MOVE UP"; tm.cueTone = dist > lv.tol * 3 ? "warn" : "info"; }
      else if (big === Math.abs(right)) { tm.cue = right > 0 ? "◀ LEFT" : "RIGHT ▶"; tm.cueTone = dist > lv.tol * 3 ? "warn" : "info"; }
      else { tm.cue = up > 0 ? "▼ LOWER" : "▲ HIGHER"; tm.cueTone = dist > lv.tol * 3 ? "warn" : "info"; }
      tm.status = `SLOT ${Math.round(dist)} M · IN POSITION ${pct}%`;
      tm.statusTone = dist <= lv.tol ? "good" : dist <= lv.tol * 3 ? "info" : "warn";
      c.setTarget(slotP);
      tm.marker = dist > 150;
    },
    result() {
      const sc = scoreFormation(tally, true);
      return {
        score: sc.total, parts: sc.parts,
        stats: [
          { label: "In position", value: tally.time > 0 ? `${Math.round((tally.inPos / tally.time) * 100)}%` : "—" },
          { label: "Average quality", value: tally.time > 0 ? `${Math.round((tally.quality / tally.time) * 100)}%` : "—" },
          { label: "Breakaways", value: String(tally.breakaways) },
          { label: "Near misses", value: String(tally.nearMisses) },
        ],
      };
    },
    dispose(c) {
      c.group.remove(lead.group);
      lead.dispose();
      c.setTarget(null);
    },
  };
  return s;
};
