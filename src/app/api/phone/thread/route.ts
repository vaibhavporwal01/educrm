import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { phoneIdentity } from "@/lib/phone";
import { settle, type CallRow } from "@/lib/calls";
import { firstName } from "@/lib/present";

export const runtime = "nodejs";

/** What this simulated phone shows: only its own threads, and any call ringing for it. */
export const GET = withDb(async (req: NextRequest) => {
  const sql = db();
  const u = new URL(req.url);
  const who = await phoneIdentity(sql, u.searchParams.get("persona"), u.searchParams.get("token"), u.searchParams.get("phone"), null);
  const H = { "Cache-Control": "no-store" };
  if (!who) return NextResponse.json({ error: "unknown_phone" }, { status: 404, headers: H });
  if (!who.studentId) return NextResponse.json({ messages: [], call: null }, { headers: H });
  const rows = await sql<{ id: string; channel: string; direction: string; body_redacted: string; meta: Record<string, unknown>; created_at: Date; author: string | null }[]>`
    select i.id, i.channel, i.direction, i.body_redacted, i.meta, i.created_at, u.name as author from interactions i left join users u on u.id = i.author_user_id
    where i.student_id = ${who.studentId} and i.channel in ('whatsapp', 'sms', 'email', 'call', 'video')
      and (i.meta->>'held_until' is null or (i.meta->>'held_until')::timestamptz <= now()) and not (i.meta ? 'cancelled')
    order by i.created_at desc limit 80`;
  const [c0] = await sql<CallRow[]>`select * from calls where student_id = ${who.studentId} and state <> 'ended' order by created_at desc limit 1`;
  const c = c0 ? await settle(sql, c0) : null;
  const [caller] = c?.user_id ? await sql<{ name: string }[]>`select name from users where id = ${c.user_id}` : [];
  const [consent] = await sql<{ consent_status: string }[]>`select consent_status from students where id = ${who.studentId}`;
  return NextResponse.json({
    name: who.name,
    contactStopped: consent?.consent_status === "withdrawn",
    messages: rows.reverse().map((r) => ({
      id: r.id, channel: r.channel, direction: r.direction, body: r.body_redacted, at: r.created_at, author: r.author ? firstName(r.author) : null,
      missed: !!r.meta?.missed, duration: typeof r.meta?.duration_sec === "number" ? r.meta.duration_sec : null, outcome: r.meta?.outcome ?? null,
    })),
    call: c && c.state !== "ended" ? { id: c.id, kind: c.kind, state: c.state, from: caller ? `${firstName(caller.name)}, Northfield Admissions` : "Northfield Admissions", answeredAt: c.answered_at } : null,
  }, { headers: H });
});
