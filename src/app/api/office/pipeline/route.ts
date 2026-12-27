import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { studentScope } from "@/lib/scope";
import { replyDueAt } from "@/lib/time";
import { CARD_MAX, ColumnQuery } from "@/lib/pipeline";

export const runtime = "nodejs";

type Card = {
  id: string; name: string; course: string; last_exam: string | null; next_step: string | null; next_step_at: Date | null;
  waiting_since: Date | null; owner_name: string | null; since: Date | null; total: number;
};

/** One pipeline column: at most 25 cards, names and course only, no contacts. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const p = ColumnQuery.safeParse(Object.fromEntries([...url.searchParams].filter(([, v]) => v !== "")));
  if (!p.success) throw new Refusal("bad_request", { action: "list_pipeline", detail: { reason: "bad_query" } });
  const { stage, owner } = p.data;
  const conds = [studentScope(sql, user), sql`s.stage = ${stage}`];
  if (owner && user.role !== "counsellor") conds.push(sql`s.owner_id = ${owner}`);
  const where = conds.reduce((a, c) => sql`${a} and ${c}`);
  const rows = await sql<Card[]>`
    select s.id, s.name, s.course, s.last_exam, s.next_step, s.next_step_at, s.waiting_since, u.name as owner_name,
      (select max(h.at) from stage_history h where h.student_id = s.id) as since,
      count(*) over ()::int as total
    from students s left join users u on u.id = s.owner_id
    where ${where}
    order by s.waiting_since asc nulls last, s.next_step_at asc nulls last, s.created_at desc
    limit ${CARD_MAX}`;
  const always = env.reviewerMode();
  const [lost] = await sql<{ n: number }[]>`
    select count(distinct s.id)::int n from students s join stage_history h on h.student_id = s.id and h.to_stage = 'lost'
    where ${studentScope(sql, user)} and s.stage = 'lost' and h.at > date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`;
  return {
    body: {
      stage,
      total: rows[0]?.total ?? 0,
      lostThisMonth: lost.n,
      cards: rows.map((r) => ({
        id: r.id, name: r.name, course: r.course, lastExam: r.last_exam, nextStep: r.next_step, nextStepAt: r.next_step_at,
        replyDueAt: r.waiting_since ? replyDueAt(r.waiting_since, always) : null, since: r.since,
        counsellor: user.role === "counsellor" ? undefined : r.owner_name,
      })),
      serverTime: Date.now(),
    },
    log: { action: "list_pipeline", detail: { stage, count: rows.length } },
  };
});
