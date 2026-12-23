// Race results, scores and leaderboards.
import { query, withTx } from "./db";
import { cacheDel, cacheGet, cacheSet } from "./redis";

/** Leaderboards are read far more often than they change: cache briefly, drop on every new result. */
const BOARD_TTL_S = 15;
const raceKey = (course: string, laps: number) => `lb:race:${course}:${laps}`;
const scoreKey = (mode: string) => `lb:score:${mode}`;
import { COURSES, COURSE_IDS, clampLaps, type CourseId } from "../game/race/courses";

export interface OnlineRaceRow {
  userId: string;
  timeMs: number | null;
  place: number | null;
  gates: number;
}

export async function saveOnlineRace(course: CourseId, laps: number, roomCode: string, startedAt: number, rows: OnlineRaceRow[]): Promise<void> {
  await withTx(async (c) => {
    const { rows: r } = await c.query<{ id: string }>(
      "INSERT INTO races (course, laps, room_code, players, started_at) VALUES ($1, $2, $3, $4, to_timestamp($5 / 1000.0)) RETURNING id",
      [course, laps, roomCode, rows.length, startedAt],
    );
    for (const x of rows) {
      await c.query(
        "INSERT INTO race_results (race_id, user_id, course, laps, time_ms, place, gates, online) VALUES ($1, $2, $3, $4, $5, $6, $7, true)",
        [r[0].id, x.userId, course, laps, x.timeMs, x.place, x.gates],
      );
    }
  });
  await cacheDel(raceKey(course, laps));
}

/** Best time (ms) per user for a course, for "personal best" flags in results. */
export async function personalBests(userIds: string[], course: CourseId, laps: number): Promise<Map<string, number>> {
  if (!userIds.length) return new Map();
  const rows = await query<{ user_id: string; best: number }>(
    "SELECT user_id, min(time_ms) AS best FROM race_results WHERE user_id = ANY($1::uuid[]) AND course = $2 AND laps = $3 AND time_ms IS NOT NULL GROUP BY user_id",
    [userIds, course, laps],
  );
  return new Map(rows.map((r) => [r.user_id, Number(r.best)]));
}

export function validCourse(v: unknown): CourseId | null {
  return typeof v === "string" && (COURSE_IDS as string[]).includes(v) ? (v as CourseId) : null;
}

/** Solo time trial. The physics cap speed, so anything faster than ~Mach 2.2 on the racing line is rejected. */
export async function saveSoloTime(userId: string, course: CourseId, lapsIn: unknown, timeMsIn: unknown, minTimeMs: number): Promise<boolean> {
  const laps = clampLaps(COURSES[course], typeof lapsIn === "number" ? lapsIn : undefined);
  const timeMs = typeof timeMsIn === "number" && Number.isFinite(timeMsIn) ? Math.round(timeMsIn) : NaN;
  if (!(timeMs >= minTimeMs && timeMs < 60 * 60 * 1000)) return false;
  await query(
    "INSERT INTO race_results (user_id, course, laps, time_ms, gates, online) VALUES ($1, $2, $3, $4, 0, false)",
    [userId, course, laps, timeMs],
  );
  await cacheDel(raceKey(course, laps));
  return true;
}

export const SCORE_MODES = ["score", "mission"] as const;
export type ScoreMode = (typeof SCORE_MODES)[number];

export async function saveScore(userId: string, body: Record<string, unknown>): Promise<boolean> {
  const mode = SCORE_MODES.includes(body.mode as ScoreMode) ? (body.mode as ScoreMode) : null;
  const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);
  const score = n(body.score, 5_000_000), duration = n(body.duration, 6 * 3600), maxSpeed = n(body.maxSpeed, 4000), himals = n(body.himals, 10);
  if (!mode || score === null || duration === null || maxSpeed === null || himals === null) return false;
  // a plausibility bound: scoring tops out around 5x multiplier x combo; ~2,500 points a second is generous
  if (score > 2500 * Math.max(10, duration) + 60_000) return false;
  await query(
    "INSERT INTO scores (user_id, mode, score, duration_s, max_speed, himals) VALUES ($1, $2, $3, $4, $5, $6)",
    [userId, mode, score, duration, maxSpeed, himals],
  );
  await cacheDel(scoreKey(mode));
  return true;
}

export interface BoardRow {
  rank: number;
  userId: string;
  name: string;
  color: number;
  guest: boolean;
  value: number;
  at: string;
}

export async function raceBoard(course: CourseId, laps: number): Promise<BoardRow[]> {
  const hit = await cacheGet<BoardRow[]>(raceKey(course, laps));
  if (hit) return hit;
  const rows = await raceBoardQuery(course, laps, 25);
  await cacheSet(raceKey(course, laps), rows, BOARD_TTL_S);
  return rows;
}

async function raceBoardQuery(course: CourseId, laps: number, limit: number): Promise<BoardRow[]> {
  const rows = await query<{ user_id: string; name: string; color: number; is_guest: boolean; time_ms: number; created_at: Date }>(
    `SELECT b.user_id, u.name, u.color, u.is_guest, b.time_ms, b.created_at FROM (
        SELECT DISTINCT ON (user_id) user_id, time_ms, created_at
          FROM race_results WHERE course = $1 AND laps = $2 AND time_ms IS NOT NULL
          ORDER BY user_id, time_ms, created_at) b
       JOIN users u ON u.id = b.user_id
      ORDER BY b.time_ms, b.created_at LIMIT $3`,
    [course, laps, limit],
  );
  return rows.map((r, i) => ({ rank: i + 1, userId: r.user_id, name: r.name, color: r.color, guest: r.is_guest, value: r.time_ms, at: r.created_at.toISOString() }));
}

export async function scoreBoard(mode: ScoreMode): Promise<BoardRow[]> {
  const hit = await cacheGet<BoardRow[]>(scoreKey(mode));
  if (hit) return hit;
  const rows = await scoreBoardQuery(mode, 25);
  await cacheSet(scoreKey(mode), rows, BOARD_TTL_S);
  return rows;
}

async function scoreBoardQuery(mode: ScoreMode, limit: number): Promise<BoardRow[]> {
  const rows = await query<{ user_id: string; name: string; color: number; is_guest: boolean; score: number; created_at: Date }>(
    `SELECT b.user_id, u.name, u.color, u.is_guest, b.score, b.created_at FROM (
        SELECT DISTINCT ON (user_id) user_id, score, created_at
          FROM scores WHERE mode = $1 ORDER BY user_id, score DESC, created_at) b
       JOIN users u ON u.id = b.user_id
      ORDER BY b.score DESC, b.created_at LIMIT $2`,
    [mode, limit],
  );
  return rows.map((r, i) => ({ rank: i + 1, userId: r.user_id, name: r.name, color: r.color, guest: r.is_guest, value: r.score, at: r.created_at.toISOString() }));
}

export interface UserStats {
  races: number;
  wins: number;
  podiums: number;
  bestTimes: Array<{ course: CourseId; laps: number; timeMs: number }>;
  bestScore: number;
}

export async function userStats(userId: string): Promise<UserStats> {
  const [agg, best, score] = await Promise.all([
    query<{ races: string; wins: string; podiums: string }>(
      `SELECT count(*) FILTER (WHERE online) AS races, count(*) FILTER (WHERE online AND place = 1) AS wins,
              count(*) FILTER (WHERE online AND place <= 3) AS podiums FROM race_results WHERE user_id = $1`, [userId]),
    query<{ course: CourseId; laps: number; best: number }>(
      "SELECT course, laps, min(time_ms) AS best FROM race_results WHERE user_id = $1 AND time_ms IS NOT NULL GROUP BY course, laps ORDER BY course, laps", [userId]),
    query<{ best: number | null }>("SELECT max(score) AS best FROM scores WHERE user_id = $1", [userId]),
  ]);
  return {
    races: Number(agg[0]?.races ?? 0),
    wins: Number(agg[0]?.wins ?? 0),
    podiums: Number(agg[0]?.podiums ?? 0),
    bestTimes: best.map((b) => ({ course: b.course, laps: b.laps, timeMs: Number(b.best) })),
    bestScore: Number(score[0]?.best ?? 0),
  };
}
