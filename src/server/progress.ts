// Verified pilot progress: XP the game server has refereed itself (online races and battles).
// Browsers never write XP here. Their own progress (solo flights) stays in the browser, so
// faked local data can't reach another player's screen or a leaderboard.
import { query, withTx } from "./db";
import { battleXp, onlineRaceXp } from "../game/progression/xp";
import { levelFor } from "../game/progression/levels";
import { titleUnlocked } from "../game/progression/cosmetics";
import type { Difficulty } from "../game/combat/campaign";

export interface PilotSummary {
  xp: number;
  level: number;
  title: string;
  races: number;
  raceWins: number;
  podiums: number;
  battles: number;
  battleWins: number;
  kills: number;
}

interface Row {
  user_id: string;
  xp: number;
  races: number;
  race_wins: number;
  podiums: number;
  battles: number;
  battle_wins: number;
  kills: number;
  title: string;
}

const toSummary = (r: Row | undefined): PilotSummary => {
  const xp = Number(r?.xp ?? 0), level = levelFor(xp).level;
  const title = r && titleUnlocked(r.title, level) ? r.title : "rookie";
  return {
    xp, level, title,
    races: Number(r?.races ?? 0), raceWins: Number(r?.race_wins ?? 0), podiums: Number(r?.podiums ?? 0),
    battles: Number(r?.battles ?? 0), battleWins: Number(r?.battle_wins ?? 0), kills: Number(r?.kills ?? 0),
  };
};

export async function pilotSummary(userId: string): Promise<PilotSummary> {
  const rows = await query<Row>("SELECT * FROM pilot_progress WHERE user_id = $1", [userId]);
  return toSummary(rows[0]);
}

/** XP after crediting, per user. */
export type Credited = Map<string, number>;

const UPSERT = `
  INSERT INTO pilot_progress AS p (user_id, xp, races, race_wins, podiums, battles, battle_wins, kills)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  ON CONFLICT (user_id) DO UPDATE SET
    xp = least(p.xp + EXCLUDED.xp, 50000000), races = p.races + EXCLUDED.races, race_wins = p.race_wins + EXCLUDED.race_wins,
    podiums = p.podiums + EXCLUDED.podiums, battles = p.battles + EXCLUDED.battles, battle_wins = p.battle_wins + EXCLUDED.battle_wins,
    kills = p.kills + EXCLUDED.kills, updated_at = now()
  RETURNING user_id, xp`;

/** An online race the server refereed. `racers` counts everyone who raced, signed in or not. */
export async function creditRace(rows: Array<{ userId: string; timeMs: number | null; place: number | null; gates: number }>, racers: number): Promise<Credited> {
  const out: Credited = new Map();
  await withTx(async (c) => {
    for (const r of rows) {
      const xp = onlineRaceXp(r, racers);
      const multi = racers >= 2 && r.place !== null;
      const res = await c.query<{ user_id: string; xp: number }>(UPSERT, [
        r.userId, xp, 1, multi && r.place === 1 ? 1 : 0, multi && r.place! <= 3 ? 1 : 0, 0, 0, 0,
      ]);
      if (res.rows[0]) out.set(r.userId, Number(res.rows[0].xp));
    }
  });
  return out;
}

/** An online battle the server refereed: kills and the outcome come from its own simulation. */
export async function creditBattle(mode: "combat" | "dogfight", difficulty: Difficulty, rows: Array<{ userId: string; kills: number; won: boolean }>): Promise<Credited> {
  const out: Credited = new Map();
  await withTx(async (c) => {
    for (const r of rows) {
      const kills = Math.max(0, Math.min(1000, Math.floor(r.kills)));
      const xp = battleXp({ mode, kills, won: r.won, difficulty }).total;
      const res = await c.query<{ user_id: string; xp: number }>(UPSERT, [r.userId, xp, 0, 0, 0, 1, r.won ? 1 : 0, kills]);
      if (res.rows[0]) out.set(r.userId, Number(res.rows[0].xp));
    }
  });
  return out;
}

/** Level and title for players joining a room (one query for the lot). */
export async function pilotBriefs(userIds: string[]): Promise<Map<string, { level: number; title: string }>> {
  if (!userIds.length) return new Map();
  const rows = await query<Row>("SELECT * FROM pilot_progress WHERE user_id = ANY($1::uuid[])", [userIds]);
  const out = new Map<string, { level: number; title: string }>();
  for (const id of userIds) {
    const s = toSummary(rows.find((r) => r.user_id === id));
    out.set(id, { level: s.level, title: s.title });
  }
  return out;
}

/** Shows a callsign title to other players. Refused unless the verified level has earned it. */
export async function setTitle(userId: string, title: unknown): Promise<PilotSummary | null> {
  if (typeof title !== "string" || title.length > 32) return null;
  const s = await pilotSummary(userId);
  if (!titleUnlocked(title, s.level)) return null;
  await query(
    `INSERT INTO pilot_progress (user_id, title) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET title = EXCLUDED.title, updated_at = now()`,
    [userId, title],
  );
  return { ...s, title };
}
