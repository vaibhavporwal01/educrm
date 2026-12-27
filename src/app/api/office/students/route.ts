import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { studentScope, UUID_RE } from "@/lib/scope";
import { replyDueAt } from "@/lib/time";

export const runtime = "nodejs";

const PAGE_MAX = 25;

const Query = z.object({
  q: z.string().trim().max(60).optional(),
  view: z.enum(["all", "needs_reply", "new_today", "high_interest", "no_contact_7d"]).default("all"),
  stage: z.enum(["new", "contacted", "counselling", "applied", "enrolled", "lost"]).optional(),
  course: z.string().max(60).optional(),
  source: z.string().max(60).optional(),
  owner: z.string().regex(UUID_RE).optional(),
  sort: z.enum(["name", "course", "stage", "interest", "source", "owner", "last_contact", "reply_due", "next_step"]).default("reply_due"),
  dir: z.enum(["asc", "desc"]).default("asc"),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).default(PAGE_MAX),
});

type Row = {
  id: string; name: string; course: string; stage: string; interest: string | null; source: string; owner_name: string | null;
  last_contact_at: Date | null; last_contact_channel: string | null; waiting_since: Date | null; next_step: string | null; mobile: string | null; total: number;
};

/** Students table. Filters and sort on the server, 25 rows at most, masked mobile only. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const raw = Object.fromEntries([...url.searchParams].filter(([, v]) => v !== ""));
  const p = Query.safeParse(raw);
  if (!p.success) throw new Refusal("bad_request", { action: "list_students", detail: { reason: "bad_query" } });
  const f = p.data;
  if (f.limit > PAGE_MAX) throw new Refusal("bad_request", { action: "list_students", detail: { reason: "too_many_rows", asked: f.limit } });

  const conds = [studentScope(sql, user)];
  if (f.q) {
    if (/^\d{3}$/.test(f.q)) conds.push(sql`exists (select 1 from contact_points c where c.student_id = s.id and c.kind = 'phone' and c.last3 = ${f.q})`);
    else {
      const like = "%" + f.q.replace(/[\\%_]/g, (m) => "\\" + m) + "%";
      conds.push(sql`(s.name ilike ${like} or s.course ilike ${like})`);
    }
  }
  if (f.stage) conds.push(sql`s.stage = ${f.stage}`);
  if (f.course) conds.push(sql`s.course = ${f.course}`);
  if (f.source) conds.push(sql`s.source = ${f.source}`);
  if (f.owner && user.role !== "counsellor") conds.push(sql`s.owner_id = ${f.owner}`);
  if (f.view === "needs_reply") conds.push(sql`s.waiting_since is not null`);
  if (f.view === "new_today") conds.push(sql`s.created_at > date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`);
  if (f.view === "high_interest") conds.push(sql`s.interest = 'high'`);
  if (f.view === "no_contact_7d") conds.push(sql`(s.last_contact_at is null or s.last_contact_at < now() - interval '7 days') and s.stage not in ('enrolled', 'lost')`);
  const where = conds.reduce((a, c) => sql`${a} and ${c}`);

  // Sort keys come from a fixed list, never from raw input.
  const SORTS = {
    name: sql`s.name`, course: sql`s.course`, source: sql`s.source`, owner: sql`u.name`, next_step: sql`s.next_step`,
    stage: sql`array_position(array['new','contacted','counselling','applied','enrolled','lost'], s.stage)`,
    interest: sql`array_position(array['high','medium','low'], s.interest)`,
    last_contact: sql`s.last_contact_at`, reply_due: sql`s.waiting_since`,
  } as const;
  const dir = f.dir === "desc" ? sql`desc nulls last` : sql`asc nulls last`;
  const offset = (f.page - 1) * f.limit;

  const rows = await sql<Row[]>`
    select s.id, s.name, s.course, s.stage, s.interest, s.source, u.name as owner_name, s.last_contact_at, s.last_contact_channel,
      s.waiting_since, s.next_step,
      (select c.masked from contact_points c where c.student_id = s.id and c.kind = 'phone' order by c.created_at limit 1) as mobile,
      count(*) over ()::int as total
    from students s left join users u on u.id = s.owner_id
    where ${where}
    order by ${SORTS[f.sort]} ${dir}, s.name asc
    limit ${f.limit} offset ${offset}`;
  const total = rows[0]?.total ?? (offset > 0 ? (await sql<{ n: number }[]>`select count(*)::int n from students s left join users u on u.id = s.owner_id where ${where}`)[0].n : 0);
  const always = env.reviewerMode();
  const out = rows.map((r) => ({
    id: r.id, name: r.name, course: r.course, stage: r.stage, interest: r.interest, source: r.source,
    counsellor: user.role === "counsellor" ? undefined : r.owner_name,
    lastContactAt: r.last_contact_at, lastContactChannel: r.last_contact_channel,
    replyDueAt: r.waiting_since ? replyDueAt(r.waiting_since, always) : null,
    nextStep: r.next_step, mobile: r.mobile,
  }));
  return {
    body: { rows: out, total, page: f.page, pageSize: f.limit, serverTime: Date.now() },
    log: { action: "list_students", detail: { count: out.length, view: f.view } },
  };
});
