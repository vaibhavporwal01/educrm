import { withOffice, Refusal } from "@/lib/gate";
import { studentScope } from "@/lib/scope";
import { FU_TABS, PAGE_SIZE, tabWhere, type FuTab } from "@/lib/followups";

export const runtime = "nodejs";

/** Follow-ups list: Today, Overdue, This week, Done. Counsellors see their own students, leads their team. 25 rows a page. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const tab = (url.searchParams.get("tab") ?? "today") as FuTab;
  const page = Number(url.searchParams.get("page") ?? "1");
  if (!FU_TABS.includes(tab) || !Number.isInteger(page) || page < 1 || page > 400) throw new Refusal("bad_request", { action: "list_follow_ups" });
  const scope = studentScope(sql, user);
  const rows = await sql<{ id: string; due_at: Date; done_at: Date | null; what: string; channel: string; student_id: string; name: string; stage: string; owner: string | null }[]>`
    select f.id, f.due_at, f.done_at, f.what, f.channel, s.id as student_id, s.name, s.stage, u.name as owner
    from follow_ups f join students s on s.id = f.student_id left join users u on u.id = f.owner_id
    where ${scope} and ${tabWhere(sql, tab)}
    order by ${tab === "done" ? sql`f.done_at desc` : sql`f.due_at asc`}
    limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`;
  const counts = await sql<{ tab: string; n: number }[]>`
    select 'today' as tab, count(*)::int as n from follow_ups f join students s on s.id = f.student_id where ${scope} and ${tabWhere(sql, "today")}
    union all select 'overdue', count(*)::int from follow_ups f join students s on s.id = f.student_id where ${scope} and ${tabWhere(sql, "overdue")}
    union all select 'week', count(*)::int from follow_ups f join students s on s.id = f.student_id where ${scope} and ${tabWhere(sql, "week")}
    union all select 'done', count(*)::int from follow_ups f join students s on s.id = f.student_id where ${scope} and ${tabWhere(sql, "done")}`;
  const c = Object.fromEntries(counts.map((r) => [r.tab, r.n]));
  return {
    body: {
      rows: rows.map((r) => ({ id: r.id, dueAt: r.due_at, doneAt: r.done_at, what: r.what, channel: r.channel, studentId: r.student_id, student: r.name, stage: r.stage, counsellor: r.owner })),
      total: c[tab] ?? 0, counts: c,
    },
    log: { action: "list_follow_ups", detail: { tab, count: rows.length } },
  };
}, { roles: ["counsellor", "lead"] });
