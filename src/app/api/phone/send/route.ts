import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { lookupHash } from "@/lib/contacts";
import { deliverAsProvider, phoneIdentity } from "@/lib/phone";
import { makeToken } from "@/lib/tokens";

export const runtime = "nodejs";
const Body = z.object({
  persona: z.string().max(20).nullable().optional(), token: z.string().max(100).nullable().optional(),
  phone: z.string().max(12).nullable().optional(), name: z.string().max(60).nullable().optional(),
  channel: z.enum(["whatsapp", "sms", "email"]), text: z.string().trim().min(1).max(1000),
});

/** Demo phone: the student sends a message. It goes to the gateway as a signed provider webhook, never straight to the database. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const H = { "Cache-Control": "no-store" };
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `phone:${ip}`, 40, 1)) return NextResponse.json({ error: "rate_limited", message: "Slow down a little. Try again in a minute." }, { status: 429, headers: H });
  await hit(sql, `phone:${ip}`);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request", message: "Write a message first." }, { status: 400, headers: H });
  const who = await phoneIdentity(sql, p.data.persona ?? null, p.data.token ?? null, p.data.phone ?? null, p.data.name ?? null);
  if (!who) return NextResponse.json({ error: "unknown_phone" }, { status: 404, headers: H });
  const res = await deliverAsProvider(p.data.channel, { text: p.data.text, meta: p.data.channel === "email" ? { subject: "Admission question" } : undefined }, who);
  if (!res.ok) return NextResponse.json({ error: "gateway_refused", status: res.status }, { status: 502, headers: H });
  let token: string | null = null;
  if (!who.studentId && p.data.phone) {
    const [s] = await sql<{ id: string }[]>`select student_id as id from contact_points where value_hash = ${lookupHash("phone", p.data.phone)} order by created_at desc limit 1`;
    if (s) token = makeToken("phone", s.id);
  }
  return NextResponse.json({ ok: true, token }, { headers: H });
});
