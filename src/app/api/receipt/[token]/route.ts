import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { appendLog } from "@/lib/audit";
import { receiptView, studentForToken } from "@/lib/receipt";

export const runtime = "nodejs";
const H = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };

/** Public: the student's access receipt. The token is the only key; an unknown or expired one looks the same. */
export const GET = withDb(async (req: NextRequest, { params }: { params: Promise<{ token: string }> }) => {
  const { token } = await params;
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `receipt:${ip}`, 60, 10)) return NextResponse.json({ error: "rate_limited", message: "Too many tries. Wait a few minutes." }, { status: 429, headers: H });
  await hit(sql, `receipt:${ip}`);
  const studentId = await studentForToken(sql, token);
  if (!studentId) return NextResponse.json({ error: "not_found", message: "This link has expired or is wrong. Ask for a new one." }, { status: 404, headers: H });
  const view = await receiptView(sql, studentId);
  await appendLog({ actorId: null, actorRole: "student", deviceId: null, ip, action: "receipt_viewed", studentId, outcome: "allowed" }, sql);
  return NextResponse.json(view, { headers: H });
});
