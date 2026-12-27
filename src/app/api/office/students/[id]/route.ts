import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { documentsFor } from "@/lib/followups";
import { studentScope, UUID_RE } from "@/lib/scope";
import { replyDueAt } from "@/lib/time";
import { firstName, ROLE_LABEL } from "@/lib/present";
import { mapTimeline, timelineRows } from "@/lib/timeline";
import { fillTemplate, rulesFor } from "@/lib/gateway/send";
import { openCallFor, publicCall } from "@/lib/calls";

export const runtime = "nodejs";

const OPEN_LIMIT = 30;

type Student = {
  id: string; name: string; course: string; language: string; city: string | null; source: string; interest: string | null; stage: string;
  owner_id: string | null; owner_name: string | null; team_id: string | null; assigned_reason: string | null; consent_status: string; consent_at: Date | null;
  consent_channels: string[]; under_18: boolean; guardian_name: string | null; guardian_relation: string | null; preferred_channel: string | null;
  best_time: string | null; intake: string | null; last_exam: string | null; lost_reason: string | null; next_step: string | null; next_step_at: Date | null;
  waiting_since: Date | null; created_at: Date;
};

/** Opens one student record. Always writes a register entry and returns a viewId for polling. */
export const GET = withOffice<{ id: string }>(async (ctx, { id }) => {
  const { sql, user } = ctx;
  const action = "open_record";
  if (!UUID_RE.test(id)) throw new Refusal("not_found", { action });
  const [s] = await sql<Student[]>`
    select s.*, u.name as owner_name from students s left join users u on u.id = s.owner_id
    where s.id = ${id} and ${studentScope(sql, user)}`;
  // Out of scope looks the same as missing.
  if (!s) throw new Refusal("not_found", { action, studentId: id, detail: { reason: "out_of_scope_or_missing" } });

  // Opening more than 30 different students in 10 minutes locks the session.
  // Reviewer mode: judges share demo accounts, so count per browser and sign-in; one judge can't lock out the next.
  const shared = env.reviewerMode();
  const [{ n }] = shared
    ? await sql<{ n: number }[]>`
      select count(distinct student_id)::int as n from access_log
      where actor_id = ${user.id} and device_id = ${ctx.device.id} and action = 'open_record' and outcome = 'allowed'
        and at > greatest(now() - interval '10 minutes', ${ctx.session.created_at}::timestamptz) and student_id <> ${id}`
    : await sql<{ n: number }[]>`
      select count(distinct student_id)::int as n from access_log
      where actor_id = ${user.id} and action = 'open_record' and outcome = 'allowed' and at > now() - interval '10 minutes' and student_id <> ${id}`;
  if (n >= OPEN_LIMIT) {
    await sql`update sessions set locked_at = now(), locked_reason = 'Opened more than 30 students in 10 minutes' where id_hash = ${ctx.session.id_hash}`;
    await sql`insert into alerts (kind, severity, team_id, user_id, detail)
      values ('bulk_open', 'critical', ${user.teamId}, ${user.id}, ${`${user.name} opened more than ${OPEN_LIMIT} students in 10 minutes. Session locked.`})`;
    throw new Refusal("session_locked", { action, studentId: id, detail: { reason: "bulk_open", opened: n } });
  }

  const contacts = await sql<{ id: string; kind: string; label: string; masked: string; bad: boolean }[]>`
    select id, kind, label, masked, bad from contact_points where student_id = ${id} order by kind desc, created_at`;
  const timeline = await timelineRows(sql, id);
  const rules = await rulesFor(sql, id, env.reviewerMode());
  const templates = await sql<{ id: string; name: string; channel: string; language: string; body: string }[]>`select id, name, channel, language, body from templates order by channel, name, language`;
  const call = await openCallFor(sql, id, user.id);
  // Other students in this person's view who share a phone with this one (families). Names only.
  const sharedWith = await sql<{ id: string; name: string }[]>`
    select distinct s2.id, s2.name from contact_points c1 join contact_points c2 on c2.value_hash = c1.value_hash and c2.student_id <> c1.student_id
    join students s2 on s2.id = c2.student_id
    where c1.student_id = ${id} and c1.kind = 'phone' and ${studentScope(sql, user, "s2")} limit 5`;
  const followUps = await sql<{ id: string; due_at: Date; what: string; channel: string; done_at: Date | null }[]>`
    select id, due_at, what, channel, done_at from follow_ups where student_id = ${id} and done_at is null order by due_at limit 10`;
  const docRows = await sql<{ name: string; status: string }[]>`select name, status from documents where student_id = ${id}`;
  // The full checklist for the course, with whatever has been ticked so far.
  const documents = documentsFor(s.course).map((name) => ({ name, status: docRows.find((d) => d.name === name)?.status ?? "pending" }));
  const opened = await sql<{ name: string | null; role: string | null; at: Date }[]>`
    select u.name, a.actor_role as role, a.at from access_log a left join users u on u.id = a.actor_id
    where a.student_id = ${id} and a.action = 'open_record' and a.outcome = 'allowed' order by a.id desc limit 5`;
  const [view] = await sql<{ id: string }[]>`
    insert into record_views (user_id, session_hash, student_id, expires_at) values (${user.id}, ${ctx.session.id_hash}, ${id}, now() + interval '15 minutes') returning id`;

  return {
    body: {
      viewId: view.id,
      student: {
        id: s.id, name: s.name, course: s.course, language: s.language, city: s.city, source: s.source, interest: s.interest, stage: s.stage,
        owner: s.owner_name, assignedReason: s.assigned_reason, consentStatus: s.consent_status, consentAt: s.consent_at, consentChannels: s.consent_channels,
        under18: s.under_18, guardianName: s.guardian_name, guardianRelation: s.guardian_relation, preferredChannel: s.preferred_channel, bestTime: s.best_time,
        intake: s.intake, lastExam: s.last_exam, lostReason: s.lost_reason, nextStep: s.next_step, nextStepAt: s.next_step_at,
        replyDueAt: s.waiting_since ? replyDueAt(s.waiting_since, env.reviewerMode()) : null, createdAt: s.created_at,
      },
      contacts: contacts.map((c) => ({ id: c.id, kind: c.kind, label: c.label, masked: c.masked, bad: c.bad })),
      timeline: mapTimeline(timeline),
      rules: { whatsappOpen: rules.whatsappOpen, quiet: rules.quiet, recentInbound: rules.recentInbound, reviewerMode: rules.reviewerMode, consent: rules.consent },
      templates: templates.map((t) => ({ id: t.id, name: t.name, channel: t.channel, language: t.language, preview: fillTemplate(t.body, s) })),
      call: call ? publicCall(call) : null,
      sharedWith,
      followUps, documents,
      openedBy: [
        { who: `${firstName(user.name)}, ${ROLE_LABEL[user.role]}`, at: new Date() },
        ...opened.map((o) => ({ who: `${firstName(o.name)}, ${ROLE_LABEL[o.role ?? ""] ?? "staff"}`, at: o.at })),
      ].slice(0, 5),
      serverTime: Date.now(),
    },
    log: { action, studentId: id },
  };
});
