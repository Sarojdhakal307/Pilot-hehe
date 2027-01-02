// Aircraft types and paint schemes. Shared by the browser (model, flight, hangar) and the server
// (damage taken, lock time against stealth). All aircraft are fictional.
import { JET, type JetSpec } from "../physics/aero";

export type AircraftId = "light" | "fighter" | "interceptor" | "stealth" | "stol";
/** The jets, flown in every mode. The "stol" mountain plane is for the Real Nepal world only. */
export const AIRCRAFT_IDS: AircraftId[] = ["light", "fighter", "interceptor", "stealth"];

/** Shape of the code-built model (see jetModel.ts). Lengths in metres, nose toward -Z. */
export interface AircraftShape {
  /** Fuselage lathe profile: [radius, z] from tail (+z) to nose (-z). */
  body: Array<[number, number]>;
  /** Lathe segments: few = faceted (stealth), many = round. */
  facets: number;
  /** Fuselage height vs width. */
  squash: number;
  /** Right wing planform [x, z]; mirrored for the left wing. */
  wing: Array<[number, number]>;
  wingY: number;
  /** Right horizontal stabiliser planform (relative to its hinge), or null for none. */
  stab: Array<[number, number]> | null;
  stabAt: [number, number, number];
  /** Canard foreplanes (right one), or null. */
  canard: Array<[number, number]> | null;
  canardAt: [number, number, number];
  /** Vertical tails: fin outline [z, y] (z aft), count 1 or 2, x offset and outward cant (rad). */
  fin: Array<[number, number]>;
  fins: 1 | 2;
  finX: number;
  finCant: number;
  /** Intakes: x offset, y, z centre, length, width, height. */
  intake: { x: number; y: number; z: number; len: number; w: number; h: number };
  /** Engine nozzles: count, x offset, z of the exit, radius. */
  nozzles: 1 | 2;
  nozzleX: number;
  nozzleZ: number;
  nozzleR: number;
  canopyZ: number;
  canopyLen: number;
  /** Wingtip missile rails. */
  rails: boolean;
  /** A propeller plane: an engine and propeller on each wing (right one's hub, blade length) instead of jets, intakes and weapons. */
  props?: { x: number; y: number; z: number; r: number };
}

export interface AircraftDef {
  id: AircraftId;
  name: string;
  role: string;
  blurb: string;
  /** 1..5 bars for the hangar. */
  stats: { speed: number; agility: number; armor: number; stealth: number };
  spec: JetSpec;
  /** Damage multiplier (lower = tougher). */
  damageTaken: number;
  /** Enemy locks on this aircraft take this many times longer. */
  lockTime: number;
  shape: AircraftShape;
}

const FIGHTER_SHAPE: AircraftShape = {
  body: [[0, 7.9], [0.22, 7.2], [0.5, 6.0], [0.72, 4.6], [0.84, 3.0], [0.9, 1.0], [0.92, -2.0], [0.88, -5.2], [0.78, -6.9], [0.66, -7.4]],
  facets: 20, squash: 0.82,
  wing: [[0.75, -2.2], [5.3, 2.35], [5.3, 3.0], [0.75, 3.0]], wingY: 0,
  stab: [[0, -0.9], [2.5, 0.4], [2.5, 1.0], [0, 1.2]], stabAt: [0.85, 0, 5.9],
  canard: null, canardAt: [0, 0, 0],
  fin: [[3.6, 0.55], [6.6, 3.4], [7.2, 3.4], [6.9, 0.55]], fins: 1, finX: 0, finCant: 0,
  intake: { x: 0.95, y: -0.25, z: -0.2, len: 4.2, w: 0.55, h: 0.75 },
  nozzles: 1, nozzleX: 0, nozzleZ: 7.35, nozzleR: 0.62,
  canopyZ: -3.6, canopyLen: 1.75, rails: false,
};

export const AIRCRAFT: Record<AircraftId, AircraftDef> = {
  light: {
    id: "light", name: "Garuda LF-1", role: "Light fighter",
    blurb: "Small and nimble. Out-turns everything, but slower and easier to knock down.",
    stats: { speed: 2, agility: 5, armor: 2, stealth: 2 },
    spec: { ...JET, mass: 8600, wingArea: 25, thrustDry: 60000, thrustAB: 98000, cd0: 0.03, pitchRate: 1.4, rollRate: 4.4, yawRate: 0.46, maxG: 9.5, gearHeight: 2.0 },
    damageTaken: 1.2, lockTime: 1,
    shape: {
      body: [[0, 6.6], [0.2, 6.0], [0.48, 5.0], [0.66, 3.8], [0.76, 2.4], [0.8, 0.6], [0.8, -1.8], [0.74, -4.4], [0.62, -5.8], [0.5, -6.2]],
      facets: 18, squash: 0.85,
      wing: [[0.7, -0.9], [4.5, 1.5], [4.5, 2.2], [0.7, 2.7]], wingY: -0.05,
      stab: [[0, -0.6], [2.0, 0.4], [2.0, 0.9], [0, 1.0]], stabAt: [0.7, 0.1, 5.0],
      canard: null, canardAt: [0, 0, 0],
      fin: [[3.0, 0.5], [5.4, 2.9], [6.0, 2.9], [5.9, 0.5]], fins: 1, finX: 0, finCant: 0,
      intake: { x: 0.82, y: -0.2, z: -0.4, len: 3.4, w: 0.45, h: 0.62 },
      nozzles: 1, nozzleX: 0, nozzleZ: 6.15, nozzleR: 0.52,
      canopyZ: -3.0, canopyLen: 1.6, rails: true,
    },
  },
  fighter: {
    id: "fighter", name: "Himal F-7", role: "Fighter",
    blurb: "The all-rounder. Fast, agile and tough enough for any mission.",
    stats: { speed: 3, agility: 4, armor: 3, stealth: 2 },
    spec: { ...JET }, damageTaken: 1, lockTime: 1, shape: FIGHTER_SHAPE,
  },
  interceptor: {
    id: "interceptor", name: "Everest IX-9", role: "Heavy interceptor",
    blurb: "Twin engines and armour. The fastest climber and hardest to kill, but turns wide.",
    stats: { speed: 5, agility: 2, armor: 5, stealth: 1 },
    spec: { ...JET, mass: 16500, wingArea: 36, thrustDry: 118000, thrustAB: 215000, cd0: 0.029, inducedK: 0.12, pitchRate: 0.95, rollRate: 2.6, yawRate: 0.32, maxG: 7.5, gearHeight: 2.5 },
    damageTaken: 0.72, lockTime: 1,
    shape: {
      body: [[0, 9.2], [0.3, 8.6], [0.75, 7.4], [1.0, 5.6], [1.1, 3.2], [1.12, 0.5], [1.08, -2.8], [0.96, -6.0], [0.8, -8.0], [0.62, -8.9]],
      facets: 22, squash: 0.7,
      wing: [[1.0, -1.8], [6.0, 2.9], [6.0, 3.6], [1.0, 4.2]], wingY: 0.15,
      stab: [[0, -0.8], [2.8, 0.7], [2.8, 1.3], [0, 1.5]], stabAt: [1.15, 0, 7.0],
      canard: null, canardAt: [0, 0, 0],
      fin: [[4.4, 0.5], [7.4, 3.3], [8.1, 3.3], [8.0, 0.5]], fins: 2, finX: 0.95, finCant: 0.12,
      intake: { x: 1.3, y: -0.2, z: -0.6, len: 5.6, w: 0.75, h: 0.95 },
      nozzles: 2, nozzleX: 0.62, nozzleZ: 8.6, nozzleR: 0.56,
      canopyZ: -4.6, canopyLen: 2.1, rails: false,
    },
  },
  stealth: {
    id: "stealth", name: "Shikhar S-1", role: "Stealth fighter",
    blurb: "Advanced and hard to see on radar: enemy locks take longer. Fast without afterburner.",
    stats: { speed: 4, agility: 4, armor: 3, stealth: 5 },
    spec: { ...JET, mass: 14000, wingArea: 34, thrustDry: 110000, thrustAB: 168000, cd0: 0.029, pitchRate: 1.25, rollRate: 3.7, yawRate: 0.4, maxG: 9, gearHeight: 2.4 },
    damageTaken: 0.95, lockTime: 1.6,
    shape: {
      body: [[0, 8.4], [0.3, 7.8], [0.7, 6.6], [0.95, 4.8], [1.05, 2.4], [1.05, -0.5], [0.98, -3.6], [0.8, -6.0], [0.5, -7.8], [0.3, -8.4]],
      facets: 6, squash: 0.55,
      wing: [[0.9, -3.4], [5.6, 2.2], [5.4, 3.2], [0.9, 3.6]], wingY: 0.05,
      stab: [[0, -0.6], [2.4, 0.9], [2.2, 1.6], [0, 1.5]], stabAt: [1.0, 0, 7.0],
      canard: null, canardAt: [0, 0, 0],
      fin: [[4.8, 0.5], [6.6, 2.6], [7.4, 2.6], [7.4, 0.5]], fins: 2, finX: 1.05, finCant: 0.45,
      intake: { x: 1.15, y: -0.05, z: -1.4, len: 4.4, w: 0.6, h: 0.7 },
      nozzles: 2, nozzleX: 0.55, nozzleZ: 7.9, nozzleR: 0.46,
      canopyZ: -4.2, canopyLen: 1.9, rails: false,
    },
  },
  stol: {
    id: "stol", name: "Danphe T-2", role: "Mountain plane",
    blurb: "A twin-propeller plane for short mountain runways like Lukla. Slow, but it takes off and stops in a few hundred metres. No afterburner or weapons, and the wheels stay down.",
    stats: { speed: 1, agility: 2, armor: 1, stealth: 1 },
    spec: {
      mass: 5600, wingArea: 39, thrustDry: 28000, thrustAB: 28000, cd0: 0.036, inducedK: 0.045, clAlpha: 6, alphaStall: 0.37, clMax: 2.2,
      gearDrag: 0, maxG: 3.5, minG: -1.2, pitchRate: 0.7, rollRate: 1.3, yawRate: 0.35, gearHeight: 1.9, bellyHeight: 1.9,
      propSpeed: 55, rotateSpeed: 36, authoritySpeed: 48, fixedGear: true,
    },
    damageTaken: 1.5, lockTime: 1,
    shape: {
      body: [[0, 7.9], [0.14, 7.7], [0.42, 6], [0.72, 3.6], [0.9, 1.6], [0.92, -3.4], [0.84, -4.6], [0.62, -5.8], [0.3, -6.9], [0.1, -7.2]],
      facets: 20, squash: 1,
      wing: [[0, -2], [9.9, -1.5], [9.9, 0], [0, 0.15]], wingY: 1,
      stab: [[0, -0.8], [3.2, -0.45], [3.2, 0.6], [0, 0.75]], stabAt: [0.1, 1.5, 7],
      canard: null, canardAt: [0, 0, 0],
      fin: [[5, 0.3], [6.6, 3.3], [8, 3.3], [7.9, 0.2]], fins: 1, finX: 0, finCant: 0,
      intake: { x: 0, y: 0, z: 0, len: 0, w: 0, h: 0 },
      nozzles: 1, nozzleX: 0, nozzleZ: 8, nozzleR: 0.3,
      canopyZ: -4.3, canopyLen: 1.1, rails: false, props: { x: 2.9, y: 0.85, z: -3.1, r: 1.3 },
    },
  },
};

/** The aircraft a player has chosen for this world. */
export function chosenAircraft(s: { aircraft: AircraftId; mountainPlane: boolean }, world: string): AircraftId {
  return world === "real" && s.mountainPlane ? "stol" : s.aircraft;
}

export function isAircraft(v: unknown): v is AircraftId {
  return typeof v === "string" && Object.hasOwn(AIRCRAFT, v);
}

// Paints live in their own registry; re-exported here for existing imports.
export {
  Pattern, SKIN_IDS, SKINS, ENEMY_PAINTS, COLLECTIONS, isSkin, skinDef, sanitizeMod, applyMod, paintKey, randomMod, luminance, MOD_LIMITS,
  type SkinId, type SkinDef, type PaintMod, type PaintCollection,
} from "./paints";

/** Damage after the target aircraft's armour. */
export function damageFor(aircraft: AircraftId, dmg: number): number {
  return Math.max(1, Math.round(dmg * AIRCRAFT[aircraft].damageTaken));
}
