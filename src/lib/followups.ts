import "server-only";
import type postgres from "postgres";

export const FU_TABS = ["today", "overdue", "week", "done"] as const;
export type FuTab = (typeof FU_TABS)[number];
export const FU_CHANNELS = ["call", "whatsapp", "sms", "email", "video", "walkin"] as const;
export const PAGE_SIZE = 25;

/** The checklist for a course. MBA and MCA also need a graduation marksheet. */
export function documentsFor(course: string): string[] {
  const base = ["Class 10 marksheet", "Class 12 marksheet", "ID proof", "Photo"];
  return /^(MBA|MCA)/.test(course) ? [...base.slice(0, 2), "Graduation marksheet", ...base.slice(2)] : base;
}

/** IST day boundaries as SQL fragments. */
export function tabWhere(sql: postgres.Sql, tab: FuTab) {
  const dayStart = sql`(date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')`;
  switch (tab) {
    case "today": return sql`f.done_at is null and f.due_at < ${dayStart} + interval '1 day'`;
    case "overdue": return sql`f.done_at is null and f.due_at < now()`;
    case "week": return sql`f.done_at is null and f.due_at < ${dayStart} + interval '7 days'`;
    case "done": return sql`f.done_at is not null and f.done_at > now() - interval '14 days'`;
  }
}

/** The student's "next step" is always the earliest open follow-up, or nothing. */
export async function syncNextStep(sql: postgres.Sql | postgres.TransactionSql, studentId: string) {
  await sql`update students s set next_step = f.what, next_step_at = f.due_at
    from (select what, due_at from follow_ups where student_id = ${studentId} and done_at is null order by due_at limit 1) f where s.id = ${studentId}`;
  await sql`update students set next_step = null, next_step_at = null
    where id = ${studentId} and not exists (select 1 from follow_ups where student_id = ${studentId} and done_at is null)`;
}
