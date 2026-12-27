import "server-only";
import type postgres from "postgres";
import { inQuietHours, nextNineAm } from "./gateway/send";

export const OUTCOMES = ["Connected", "No answer", "Busy", "Switched off", "Wrong number", "Call later"] as const;
export type Outcome = (typeof OUTCOMES)[number];
const RING_MS = 45_000;

export type CallRow = { id: string; student_id: string; user_id: string | null; kind: "call" | "video"; state: "ringing" | "active" | "ended"; created_at: Date; answered_at: Date | null; ended_at: Date | null; ended_by: string | null; outcome: string | null };

/** A call nobody answered in 45 seconds counts as ended. */
export async function settle(sql: postgres.Sql, c: CallRow): Promise<CallRow> {
  if (c.state === "ringing" && Date.now() - c.created_at.getTime() > RING_MS) {
    const [u] = await sql<CallRow[]>`update calls set state = 'ended', ended_at = now(), ended_by = 'timeout' where id = ${c.id} and state = 'ringing' returning *`;
    return u ?? c;
  }
  return c;
}

export function publicCall(c: CallRow) {
  return {
    id: c.id, kind: c.kind, state: c.state, createdAt: c.created_at, answeredAt: c.answered_at, endedAt: c.ended_at,
    answered: !!c.answered_at, needsOutcome: c.state === "ended" && !c.outcome,
  };
}

export async function openCallFor(sql: postgres.Sql, studentId: string, userId?: string): Promise<CallRow | null> {
  const [c] = userId
    ? await sql<CallRow[]>`select * from calls where student_id = ${studentId} and user_id = ${userId} and outcome is null order by created_at desc limit 1`
    : await sql<CallRow[]>`select * from calls where student_id = ${studentId} and state <> 'ended' order by created_at desc limit 1`;
  return c ? settle(sql, c) : null;
}

export async function startCall(sql: postgres.Sql, o: { studentId: string; userId: string; kind: "call" | "video"; reviewerMode: boolean }) {
  const [s] = await sql<{ consent_status: string }[]>`select consent_status from students where id = ${o.studentId}`;
  if (s?.consent_status !== "given") return { ok: false as const, code: "no_consent", message: "This student hasn't agreed to be contacted, or stopped contact." };
  const phone = await sql`select 1 from contact_points where student_id = ${o.studentId} and kind = 'phone' and not bad`;
  if (!phone.length) return { ok: false as const, code: "no_contact", message: "There is no working mobile for this student." };
  let note: string | null = null;
  if (inQuietHours()) {
    const recent = await sql`select 1 from interactions where student_id = ${o.studentId} and direction = 'in' and created_at > now() - interval '15 minutes'`;
    if (!recent.length) {
      if (!o.reviewerMode) return { ok: false as const, code: "quiet_hours", message: `Calls are held from 9 PM to 9 AM. Call after ${nextNineAm().toISOString()}.`, sendAt: nextNineAm() };
      note = "Quiet hours (9 PM to 9 AM). Allowed because reviewer mode is on.";
    }
  }
  const existing = await openCallFor(sql, o.studentId, o.userId);
  if (existing && existing.state !== "ended") return { ok: true as const, call: existing, note };
  const [c] = await sql<CallRow[]>`insert into calls (student_id, user_id, kind) values (${o.studentId}, ${o.userId}, ${o.kind}) returning *`;
  return { ok: true as const, call: c, note };
}

export async function saveOutcome(sql: postgres.Sql, o: { call: CallRow; userId: string; outcome: Outcome; note: string; callLaterAt?: Date | null }) {
  const c = o.call;
  const end = c.ended_at ?? new Date();
  const duration = c.answered_at ? Math.max(0, Math.round((end.getTime() - c.answered_at.getTime()) / 1000)) : 0;
  if (o.outcome === "Connected" && !c.answered_at) throw new Error("An unanswered call can't be saved as Connected.");
  const outcome: Outcome = o.outcome;
  return sql.begin(async (tx) => {
    if (c.state !== "ended") await tx`update calls set state = 'ended', ended_at = now(), ended_by = 'staff' where id = ${c.id}`;
    const [ix] = await tx<{ id: string }[]>`
      insert into interactions (student_id, channel, direction, author_user_id, body_redacted, meta, provider_msg_id)
      values (${c.student_id}, ${c.kind}, 'out', ${o.userId}, ${o.note}, ${tx.json({ duration_sec: duration, outcome, simulated: true } as never)}, ${"sim-call-" + c.id})
      returning id`;
    await tx`update calls set outcome = ${outcome}, note = ${o.note}, interaction_id = ${ix.id} where id = ${c.id}`;
    await tx`update students set last_contact_at = now(), last_contact_channel = ${c.kind} where id = ${c.student_id}`;
    if (outcome === "Connected") {
      // A call back clears a missed call or waiting message.
      await tx`update students set waiting_since = null, stage = case when stage = 'new' then 'contacted' else stage end where id = ${c.student_id}`;
    }
    if (outcome === "No answer" || outcome === "Busy") {
      await tx`insert into follow_ups (student_id, owner_id, due_at, what, channel) values (${c.student_id}, ${o.userId}, now() + interval '2 hours', ${`Try calling again (${outcome.toLowerCase()})`}, 'call')`;
    }
    if (outcome === "Call later" && o.callLaterAt) {
      await tx`insert into follow_ups (student_id, owner_id, due_at, what, channel) values (${c.student_id}, ${o.userId}, ${o.callLaterAt}, 'Call back at the time they asked', 'call')`;
      await tx`update students set next_step = 'Call back at the time they asked', next_step_at = ${o.callLaterAt} where id = ${c.student_id}`;
    }
    if (outcome === "Wrong number") {
      await tx`update contact_points set bad = true where id = (select id from contact_points where student_id = ${c.student_id} and kind = 'phone' and not bad order by (label = 'Mobile') desc, created_at limit 1)`;
    }
    return { interactionId: ix.id, outcome, duration };
  });
}
