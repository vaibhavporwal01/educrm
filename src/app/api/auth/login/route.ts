import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { refreshSeededData } from "@/lib/demo";
import { appendLog } from "@/lib/audit";
import { clientIp } from "@/lib/net";
import { checkPassword } from "@/lib/password";
import { createSession, cookieOptions, SESSION_COOKIE, SESSION_HOURS } from "@/lib/session";
import { reply, tooMany, hit } from "@/lib/proof";

export const runtime = "nodejs";
const Body = z.object({ email: z.string().trim().toLowerCase().email().max(200), password: z.string().min(1).max(200) });

export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply(400, { error: "bad_request", message: "Enter your work email and password." });
  if (await tooMany(sql, `login-ip:${ip}`, 30, 10)) return reply(429, { error: "rate_limited", message: "Too many attempts from this network. Wait 10 minutes." });
  await hit(sql, `login-ip:${ip}`);

  const { email, password } = parsed.data;
  const [u] = await sql<{ id: string; name: string; role: string; password_hash: string; active: boolean; failed_logins: number; locked_until: Date | null }[]>`
    select id, name, role, password_hash, active, failed_logins, locked_until from users where email = ${email}`;
  // Reviewer mode: judges share demo accounts, so wrong passwords lock the account only from that network, never for everyone.
  const shared = env.reviewerMode();
  if (shared && u && (await tooMany(sql, `login-fail:${u.id}:${ip}`, 5, 10))) {
    return reply(429, { error: "locked", message: "Too many wrong passwords from this network. Try again in 10 min." });
  }
  if (!shared && u?.locked_until && u.locked_until > new Date()) {
    const mins = Math.ceil((u.locked_until.getTime() - Date.now()) / 60000);
    return reply(429, { error: "locked", message: `Too many wrong passwords. Try again in ${mins} min.` });
  }
  if (!u || !u.active || !checkPassword(password, u.password_hash)) {
    if (u && shared) {
      await hit(sql, `login-fail:${u.id}:${ip}`);
      await appendLog({ actorId: u.id, actorRole: u.role, deviceId: null, ip, action: "sign_in", outcome: "denied", detail: { code: "wrong_password" } }, sql);
    } else if (u) {
      const n = u.failed_logins + 1;
      await sql`update users set failed_logins = ${n >= 5 ? 0 : n}, locked_until = ${n >= 5 ? new Date(Date.now() + 10 * 60000) : null} where id = ${u.id}`;
      await appendLog({ actorId: u.id, actorRole: u.role, deviceId: null, ip, action: "sign_in", outcome: "denied", detail: { code: "wrong_password", tries: n } }, sql);
    }
    return reply(401, { error: "wrong_password", message: "That email and password don't match." });
  }
  await sql`update users set failed_logins = 0, locked_until = null where id = ${u.id}`;
  // Reviewer mode: if the sample data is over 2 hours old, move it forward so the desk doesn't show "17 h late".
  if (shared) await refreshSeededData(sql).catch((e) => console.error("demo refresh failed:", (e as Error).message));
  const token = await createSession(u.id);
  await appendLog({ actorId: u.id, actorRole: u.role, deviceId: null, ip, action: "sign_in", outcome: "allowed" }, sql);
  const res = reply(200, { user: { name: u.name, role: u.role }, serverTime: Date.now(), reviewerMode: env.reviewerMode() });
  res.cookies.set(SESSION_COOKIE, token, cookieOptions(SESSION_HOURS * 3600));
  return res;
});
