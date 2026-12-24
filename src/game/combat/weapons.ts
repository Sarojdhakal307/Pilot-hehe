// Combat rules shared by the browser (HUD, effects, prediction) and the game server (authority).
// Units: metres, seconds, m/s, radians. Damage is in hit points out of JET_HP.

import { DIFFICULTY, type DifficultyDef } from "./campaign";

export const JET_HP = 100;
/** After being shot down: time before the jet can respawn. */
export const RESPAWN_MS = 4000;
/** Kill credit goes to the last attacker if the victim dies (even by terrain) within this window. */
export const KILL_CREDIT_MS = 12_000;

/** Nose cannon: hitscan-like rounds with travel time, checked by the server with lag compensation. */
export const GUN = {
  /** Rounds per second while the trigger is held (game rate, not a real M61's 100/s). */
  rate: 20,
  /** The client reports bursts at this rate while firing. */
  burstHz: 10,
  muzzleSpeed: 1050,
  range: 1400,
  damage: 5,
  /** Hit sphere around a jet: wingspan ~10 m plus generous forgiveness, so a pipper on the target hits. */
  hitRadius: 16,
  ammo: 600,
  /** Round-to-round dispersion (rad, 1 sigma). */
  spread: 0.0045,
};

/** Radar-guided missile. Fast but turn-limited: hard breaks at close range and flares defeat it. */
export const MISSILE = {
  count: 4,
  /** Seconds between launches from one jet. */
  cooldown: 1.6,
  /** Radar lock: target inside this cone (rad from the nose) and range. */
  lockCone: 40 * (Math.PI / 180),
  lockRange: 10000,
  minRange: 350,
  /** Seconds of steady tone before the lock is good. */
  lockTime: 0.7,
  /** Seeker loses the target outside this cone (rad off the missile's nose). */
  seekerCone: 55 * (Math.PI / 180),
  boost: 3.2, // s of motor burn
  topSpeed: 780, // m/s at burnout
  accel: 180, // m/s² during the burn
  drag: 0.045, // 1/s speed decay after burnout
  maxG: 30,
  fuse: 24, // proximity fuse radius (m)
  damage: 80,
  splash: 60, // damage falls off to 0 at this radius
  life: 14,
};

export const FLARES = {
  count: 24,
  /** A missile is decoyed (at most once per flare salvo) with this chance while flares are fresh. */
  decoyChance: 0.6,
  window: 1.2, // s a salvo stays effective
  cooldown: 0.8,
};

/** AI ("bandit") jets in Strike. Difficulty rises with the wave and the chosen level. */
export const BANDIT = {
  hp: 70,
  cruise: 235,
  dash: 290,
  /** Turn performance: sustained G grows with the wave. */
  g: (wave: number, d: DifficultyDef = DIFFICULTY.pilot) => Math.max(3.5, Math.min(8.5, 5 + wave * 0.5 + d.g)),
  /** Gun: aim error (rad) shrinks with the wave. */
  aimError: (wave: number, d: DifficultyDef = DIFFICULTY.pilot) => Math.max(0.012, 0.035 - wave * 0.004) * d.aim,
  missiles: (wave: number, d: DifficultyDef = DIFFICULTY.pilot) => (wave >= d.missileWave ? 2 : 0),
  gunRange: 900,
  minAgl: 260,
  ceiling: 9500,
};
/** The leader who joins a chapter's final wave: tougher, sharper and carrying more missiles. */
export const LEADER = { hp: 2.5, g: 1, aim: 0.8, missiles: 4 };

/** The longest chapter; the per-room wave count comes from the chapter (see campaign.ts). */
export const COMBAT_WAVES = 5;
/** Bandits in a wave for a given number of player jets (the leader comes on top of these). */
export function waveSize(wave: number, jets: number, d: DifficultyDef = DIFFICULTY.pilot): number {
  return Math.max(1, Math.min(10, 1 + wave + Math.floor(Math.max(0, jets - 1) * 0.75) + d.size));
}
export const WAVE_BREAK_MS = 9000;
export const COMBAT_TIME_LIMIT_MS = 15 * 60_000;
export const DOGFIGHT_TIME_LIMIT_MS = 6 * 60_000;
export const DOGFIGHT_KILLS = 10;

export const SCORE = { kill: 100, assist: 40, wave: 150, death: -25 };

/** The fictional hostile force flown by the AI. */
export const HOSTILE_FORCE = { name: "Black Talon", livery: 0x3a3f46, callsigns: ["Viper", "Razor", "Fang", "Ghost", "Talon", "Hex", "Kestrel", "Shade", "Onyx", "Vandal"] };

/** Bandit entity flag: this one is the wave leader. */
export const FLAG_LEADER = 64;

/** Snapshot entity kinds (see protocol `EntEntry`). */
export const ENT_BANDIT = 1, ENT_MISSILE = 2;
/** Entity ids: bandits and missiles share one id space, never colliding with player slots (0..7). */
export const ENT_ID_BASE = 100;
