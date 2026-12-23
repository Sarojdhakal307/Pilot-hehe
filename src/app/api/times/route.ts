import { COURSES, courseMinTimeMs } from "@/game/race/courses";
import { saveSoloTime, validCourse } from "@/server/results";
import { currentUser, fail, handle, json, allow, readJson, requireDb, sameOrigin } from "@/server/http";

/** Submit a solo time-trial result. */
export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  const user = await currentUser();
  if (!user) return fail("Not signed in.", 401);
  if (!(await allow("times", 6, 0.1, user.id))) return fail("Slow down.", 429);
  const body = await readJson(req);
  const course = validCourse(body.course);
  if (!course) return fail("Unknown course.");
  const laps = typeof body.laps === "number" ? body.laps : undefined;
  const ok = await saveSoloTime(user.id, course, laps, body.timeMs, courseMinTimeMs(COURSES[course], laps));
  return ok ? json({ ok: true }) : fail("That time isn't possible.", 422);
});
