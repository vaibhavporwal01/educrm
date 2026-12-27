import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { appendLog } from "@/lib/audit";
import { stopAllContact, studentForToken } from "@/lib/receipt";

export const runtime = "nodejs";
const H = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/** Public: Stop all contact. Takes effect at once on every channel, enforced where messages and calls are sent. */
export const POST = withDb(async (req: NextRequest, { params }: { params: Promise<{ token: string }> }) => {
  const { token } = await params;
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `receipt:${ip}`, 60, 10)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: H });
  await hit(sql, `receipt:${ip}`);
  const studentId = await studentForToken(sql, token);
  if (!studentId) return NextResponse.json({ error: "not_found", message: "This link has expired or is wrong. Ask for a new one." }, { status: 404, headers: H });
  const r = await stopAllContact(sql, studentId);
  await appendLog({ actorId: null, actorRole: "student", deviceId: null, ip, action: "stop_all_contact", studentId, outcome: "allowed", detail: { already: r.already } }, sql);
  return NextResponse.json({ ok: true, already: r.already }, { headers: H });
});
