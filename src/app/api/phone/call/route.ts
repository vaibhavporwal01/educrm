import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { deliverAsProvider, phoneIdentity } from "@/lib/phone";

export const runtime = "nodejs";
const Body = z.object({
  persona: z.string().max(20).nullable().optional(), token: z.string().max(100).nullable().optional(), phone: z.string().max(12).nullable().optional(),
  action: z.enum(["answer", "decline", "end", "missed"]), callId: z.string().uuid().optional(), kind: z.enum(["call", "video"]).default("call"),
});
const EVENT = { answer: "answered", decline: "declined", end: "ended", missed: "missed" } as const;

/** Demo phone: answer, decline or end a call, or ring the office (recorded as a missed call). All through the gateway. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const H = { "Cache-Control": "no-store" };
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `phone:${ip}`, 40, 1)) return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: H });
  await hit(sql, `phone:${ip}`);
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success || (p.data.action !== "missed" && !p.data.callId)) return NextResponse.json({ error: "bad_request" }, { status: 400, headers: H });
  const who = await phoneIdentity(sql, p.data.persona ?? null, p.data.token ?? null, p.data.phone ?? null, null);
  if (!who || (!who.studentId && p.data.action !== "missed")) return NextResponse.json({ error: "unknown_phone" }, { status: 404, headers: H });
  const meta: Record<string, unknown> = { event: EVENT[p.data.action] };
  if (p.data.callId) meta.call_id = p.data.callId;
  if (p.data.action === "missed") { meta.missed = true; meta.duration_sec = 0; }
  const res = await deliverAsProvider(p.data.kind, { meta }, who);
  return NextResponse.json({ ok: res.ok }, { status: res.ok ? 200 : 502, headers: H });
});
