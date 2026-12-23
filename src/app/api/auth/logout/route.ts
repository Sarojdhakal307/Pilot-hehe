import { cookies } from "next/headers";
import { SESSION_COOKIE, deleteSession } from "@/server/auth";
import { fail, handle, json, requireDb, sameOrigin, sessionToken } from "@/server/http";

export const POST = handle(async (req) => {
  const down = await requireDb();
  if (down) return down;
  if (!sameOrigin(req)) return fail("Bad origin.", 403);
  await deleteSession(await sessionToken());
  (await cookies()).delete(SESSION_COOKIE);
  return json({ ok: true });
});
