import { withOffice } from "@/lib/gate";
import { env } from "@/lib/env";
import { studentScope } from "@/lib/scope";
import { replyDueAt, CHANNEL_LABEL } from "@/lib/time";
import { previewText } from "@/lib/present";

export const runtime = "nodejs";

type Row = {
  id: string; name: string; course: string; source: string; stage: string; created_at: Date; waiting_since: Date | null;
  last_in_body: string | null; last_in_channel: string | null; last_in_missed: boolean | null; has_out: boolean;
  fu_due: Date | null; fu_what: string | null; fu_channel: string | null;
};

export type QueueItem = {
  studentId: string; name: string;
  kind: "late" | "reply" | "call" | "new" | "later";
  dueAt: string | null; reason: string;
};

const ORDER = { late: 0, reply: 1, call: 2, new: 3, later: 4 } as const;

/** My desk queue: late replies, replies due, calls due, new, then tomorrow's follow-ups. Each row says why it is there. */
export const GET = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const scope = user.role === "counsellor" ? studentScope(sql, user) : sql`s.owner_id = ${user.id} or (${studentScope(sql, user)} and s.owner_id is null)`;
  const rows = await sql<Row[]>`
    select s.id, s.name, s.course, s.source, s.stage, s.created_at, s.waiting_since,
      li.body_redacted as last_in_body, li.channel as last_in_channel, (li.meta->>'missed')::boolean as last_in_missed,
      exists (select 1 from interactions o where o.student_id = s.id and o.direction = 'out') as has_out,
      fu.due_at as fu_due, fu.what as fu_what, fu.channel as fu_channel
    from students s
    left join lateral (select body_redacted, channel, meta from interactions i where i.student_id = s.id and i.direction = 'in' order by created_at desc limit 1) li on true
    left join lateral (select due_at, what, channel from follow_ups f where f.student_id = s.id and f.done_at is null order by due_at limit 1) fu on true
    where (${scope}) and s.stage not in ('enrolled', 'lost')
      and (s.waiting_since is not null
        or (fu.due_at is not null and fu.due_at < date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata' + interval '2 days')
        or (s.stage = 'new' and s.created_at > now() - interval '1 day'))
    limit 200`;

  const now = Date.now();
  const always = env.reviewerMode();
  const items: QueueItem[] = rows.map((r) => {
    if (r.waiting_since) {
      const due = replyDueAt(r.waiting_since, always);
      const reason = r.last_in_missed ? "Missed call, no call back yet"
        : r.last_in_body ? previewText(r.last_in_body) : `${CHANNEL_LABEL[r.last_in_channel ?? ""] ?? "Message"} waiting`;
      return { studentId: r.id, name: r.name, kind: due.getTime() < now ? "late" : "reply", dueAt: due.toISOString(), reason };
    }
    if (r.fu_due) {
      const soon = r.fu_due.getTime() < now + 24 * 3600000;
      const kind = r.fu_channel === "call" && soon ? "call" : "later";
      return { studentId: r.id, name: r.name, kind, dueAt: r.fu_due.toISOString(), reason: r.fu_what ?? "Follow-up" };
    }
    const reason = r.last_in_missed ? "Missed call, no reply yet" : r.last_in_channel === "form" ? `Web form, ${r.course}` : `${r.source}, ${r.course}`;
    return { studentId: r.id, name: r.name, kind: "new", dueAt: r.created_at.toISOString(), reason };
  });
  items.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.dueAt ?? "").localeCompare(b.dueAt ?? ""));
  const shown = items.slice(0, 100);
  // The first load is recorded with a count. Background polls (?poll=1) are not, so the register isn't flooded.
  const poll = ctx.url.searchParams.get("poll") === "1";
  return { body: { items: shown, total: items.length, serverTime: now }, log: poll ? null : { action: "load_queue", detail: { count: shown.length } } };
});
