import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { ingest } from "@/lib/gateway/ingest";
import { makeToken, readToken } from "@/lib/tokens";
import { firstName } from "@/lib/present";

export const runtime = "nodejs";
const H = { "Cache-Control": "no-store" };
const Body = z.object({
  token: z.string().max(100).optional(),
  name: z.string().trim().max(80).optional(), mobile: z.string().trim().max(20).optional(), consent: z.boolean().optional(),
  text: z.string().trim().min(1).max(1000),
});

/** Public web chat. The first message asks for name, mobile and consent; after that a signed token names the chat. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `chat:${ip}`, 30, 5)) return NextResponse.json({ error: "rate_limited", message: "Too many messages. Wait a few minutes." }, { status: 429, headers: H });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request", message: "Write a message first." }, { status: 400, headers: H });
  await hit(sql, `chat:${ip}`);
  const sid = readToken("chat", p.data.token);
  if (sid) {
    await ingest(sql, { channel: "webchat", providerMsgId: "chat-" + crypto.randomUUID(), from: {}, toStudentId: sid, text: p.data.text });
    return NextResponse.json({ ok: true, token: p.data.token }, { headers: H });
  }
  const digits = (p.data.mobile ?? "").replace(/\D/g, "");
  if (!p.data.name || p.data.name.length < 2 || digits.length < 10 || digits.length > 13) return NextResponse.json({ error: "need_details", message: "Enter your name and a 10 digit mobile to start." }, { status: 400, headers: H });
  if (!p.data.consent) return NextResponse.json({ error: "no_consent", message: "Tick the box so a counsellor may reply." }, { status: 400, headers: H });
  const r = await ingest(sql, { channel: "webchat", providerMsgId: "chat-" + crypto.randomUUID(), from: { phone: p.data.mobile, name: p.data.name }, text: p.data.text, profile: { consent: true, source: "Web chat" } });
  return NextResponse.json({ ok: true, token: makeToken("chat", r.studentId) }, { headers: H });
});

/** The chat's own messages. Only web chat, only for the token holder. */
export const GET = withDb(async (req: NextRequest) => {
  const sid = readToken("chat", new URL(req.url).searchParams.get("token"));
  if (!sid) return NextResponse.json({ error: "unknown_chat" }, { status: 404, headers: H });
  const rows = await db()<{ id: string; direction: string; body_redacted: string; created_at: Date; author: string | null }[]>`
    select i.id, i.direction, i.body_redacted, i.created_at, u.name as author from interactions i left join users u on u.id = i.author_user_id
    where i.student_id = ${sid} and i.channel = 'webchat' order by i.created_at asc limit 100`;
  return NextResponse.json({ messages: rows.map((r) => ({ id: r.id, direction: r.direction, body: r.body_redacted, at: r.created_at, author: r.author ? firstName(r.author) : null })) }, { headers: H });
});
