import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { hashToken, readToken, SESSION_COOKIE, cookieOptions } from "@/lib/session";
import { reply } from "@/lib/proof";

export const runtime = "nodejs";

export const POST = withDb(async (req: NextRequest) => {
  const t = readToken(req);
  if (t) await db()`delete from sessions where id_hash = ${hashToken(t)}`;
  const res = reply(200, { ok: true });
  res.cookies.set(SESSION_COOKIE, "", cookieOptions(0));
  return res;
});
