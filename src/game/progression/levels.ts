// Pilot levels and ranks. Shared by the browser and the game server, so a level means the same
// thing everywhere. Pure functions, no state.

export const MAX_LEVEL = 60;

/** XP needed to go from level n to n + 1. Grows slowly so early levels come quickly. */
export function levelCost(n: number): number {
  return 300 + 75 * (n - 1);
}

/** Total XP needed to reach a level (level 1 needs 0). */
export function xpForLevel(level: number): number {
  const L = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  // sum of levelCost(1..L-1) = 300(L-1) + 75(L-1)(L-2)/2
  return 300 * (L - 1) + (75 * (L - 1) * (L - 2)) / 2;
}

export interface LevelInfo {
  level: number;
  /** XP into the current level, and the size of the level. */
  into: number;
  span: number;
  /** 0..1 through the current level (1 at the cap). */
  frac: number;
}

export function levelFor(xpIn: number): LevelInfo {
  const xp = Number.isFinite(xpIn) && xpIn > 0 ? Math.floor(xpIn) : 0;
  let level = 1;
  while (level < MAX_LEVEL && xp >= xpForLevel(level + 1)) level++;
  if (level >= MAX_LEVEL) return { level: MAX_LEVEL, into: 0, span: 0, frac: 1 };
  const base = xpForLevel(level), span = levelCost(level);
  return { level, into: xp - base, span, frac: (xp - base) / span };
}

export interface Rank {
  /** Index into RANKS, 0 = Cadet. */
  i: number;
  name: string;
  /** Level at which this rank is reached. */
  from: number;
}

/** Air-force style ranks. The insignia is drawn from the index (bars, then a star). */
export const RANKS: Rank[] = [
  { i: 0, name: "Cadet", from: 1 },
  { i: 1, name: "Pilot Officer", from: 3 },
  { i: 2, name: "Flying Officer", from: 6 },
  { i: 3, name: "Flight Lieutenant", from: 10 },
  { i: 4, name: "Squadron Leader", from: 15 },
  { i: 5, name: "Wing Commander", from: 21 },
  { i: 6, name: "Group Captain", from: 28 },
  { i: 7, name: "Air Commodore", from: 36 },
  { i: 8, name: "Air Vice-Marshal", from: 45 },
  { i: 9, name: "Air Marshal", from: 55 },
];

export function rankFor(level: number): Rank {
  let r = RANKS[0];
  for (const x of RANKS) if (level >= x.from) r = x;
  return r;
}

export function nextRank(level: number): Rank | null {
  return RANKS.find((r) => r.from > level) ?? null;
}
