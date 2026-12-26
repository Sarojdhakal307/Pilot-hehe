import { adminLog, errors, features, findPlayers, funnel, liveRooms, logAdmin, overview, performance, playerDetail, removeEntry } from "@/server/admin";
import { fail, handle, json, readJson, requireAdmin, sameOrigin } from "@/server/http";

const NOINDEX = { "X-Robots-Tag": "noindex, nofollow" };
const withNoindex = (r: Response) => { for (const [k, v] of Object.entries(NOINDEX)) r.headers.set(k, v); return r; };

/** Read-only dashboard data. Admins only (checked here and in the custom server). */
export const GET = handle(async (req) => {
  const gate = await requireAdmin();
  if ("denied" in gate) return withNoindex(gate.denied);
  const view = new URL(req.url).pathname.split("/").pop();
  const q = new URL(req.url).searchParams;
  switch (view) {
    case "overview": return withNoindex(json(await overview()));
    case "features": return withNoindex(json(await features()));
    case "funnel": return withNoindex(json(await funnel()));
    case "live": return withNoindex(json(liveRooms()));
    case "performance": return withNoindex(json(await performance()));
    case "errors": return withNoindex(json(await errors()));
    case "log": return withNoindex(json(await adminLog()));
    case "players": {
      const term = q.get("q") ?? "";
      await logAdmin(gate.admin.id, "player_search", term.slice(0, 64));
      return withNoindex(json(await findPlayers(term)));
    }
    case "player": {
      const id = q.get("id") ?? "";
      const p = await playerDetail(id);
      if (!p) return withNoindex(fail("Not found.", 404));
      await logAdmin(gate.admin.id, "player_view", id);
      return withNoindex(json(p));
    }
    default: return withNoindex(fail("Not found.", 404));
  }
});

/** Moderation: remove a leaderboard entry. Logged. */
export const POST = handle(async (req) => {
  const gate = await requireAdmin();
  if ("denied" in gate) return withNoindex(gate.denied);
  if (!sameOrigin(req)) return withNoindex(fail("Bad origin.", 403));
  const view = new URL(req.url).pathname.split("/").pop();
  if (view !== "moderate") return withNoindex(fail("Not found.", 404));
  const body = await readJson(req);
  const kind = body.kind === "score" || body.kind === "race" ? body.kind : null;
  const id = typeof body.id === "string" ? body.id : String(body.id ?? "");
  if (!kind) return withNoindex(fail("Unknown entry type.", 400));
  const done = await removeEntry(gate.admin, kind, id, typeof body.reason === "string" ? body.reason : "");
  return withNoindex(done ? json({ ok: true }) : fail("Entry not found.", 404));
});
