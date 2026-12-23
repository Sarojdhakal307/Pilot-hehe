import { COURSES, clampLaps } from "@/game/race/courses";
import { SCORE_MODES, raceBoard, scoreBoard, validCourse, type ScoreMode } from "@/server/results";
import { fail, handle, json, requireDb } from "@/server/http";

/** GET /api/leaderboard?board=race&course=phewa&laps=3  or  ?board=score&mode=score */
export const GET = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  const q = new URL(req.url).searchParams;
  if (q.get("board") === "score") {
    const mode = q.get("mode") ?? "score";
    if (!SCORE_MODES.includes(mode as ScoreMode)) return fail("Unknown mode.");
    return json({ rows: await scoreBoard(mode as ScoreMode) });
  }
  const course = validCourse(q.get("course"));
  if (!course) return fail("Unknown course.");
  const laps = clampLaps(COURSES[course], Number(q.get("laps") ?? COURSES[course].defaultLaps));
  return json({ course, laps, rows: await raceBoard(course, laps) });
});
