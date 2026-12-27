import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { phoneIdentity } from "@/lib/phone";
import { createReceiptToken } from "@/lib/receipt";

export const runtime = "nodejs";
const Body = z.object({ persona: z.string().max(20).nullable().optional(), token: z.string().max(100).nullable().optional(), phone: z.string().max(12).nullable().optional() });

/** Demo phone: the student asks for their access receipt link. In real use this link arrives by SMS. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const H = { "Cache-Control": "no-store" };
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `phone:${ip}`, 40, 1)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: H });
  await hit(sql, `phone:${ip}`);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request" }, { status: 400, headers: H });
  const who = await phoneIdentity(sql, p.data.persona ?? null, p.data.token ?? null, p.data.phone ?? null, null);
  if (!who?.studentId) return NextResponse.json({ error: "unknown_phone", message: "Send Northfield a message first." }, { status: 404, headers: H });
  const token = await createReceiptToken(sql, who.studentId);
  return NextResponse.json({ url: `/receipt/${token}` }, { headers: H });
});
