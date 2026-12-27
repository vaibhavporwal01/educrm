import { withOffice, Refusal } from "@/lib/gate";
import { AnalyticsQuery, buildAnalytics, type Fact } from "@/lib/analytics";

export const runtime = "nodejs";

/** Analytics for leads (own team) and managers. Totals only: no student names, ids or contacts leave this route. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const action = "load_analytics";
  const p = AnalyticsQuery.safeParse(Object.fromEntries([...url.searchParams].filter(([, v]) => v !== "")));
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "bad_query" } });
  const f = p.data;
  let teamId: string | null = user.role === "lead" ? user.teamId : null;
  if (user.role === "manager" && f.team) {
    const [t] = await sql<{ id: string }[]>`select id from teams where name = ${f.team}`;
    if (!t) throw new Refusal("bad_request", { action, detail: { reason: "unknown_team" } });
    teamId = t.id;
  }

  const base = [sql`(${teamId}::uuid is null or s.team_id = ${teamId})`];
  if (f.course) base.push(sql`s.course = ${f.course}`);
  if (f.source) base.push(sql`s.source = ${f.source}`);
  const scoped = base.reduce((a, c) => sql`${a} and ${c}`);
  const period = f.period === "all" ? sql`true` : sql`s.created_at >= now() - ${f.period + " days"}::interval`;

  const facts = await sql<Fact[]>`
    select s.source, s.course, s.language, coalesce(s.city, 'Not given') as city, coalesce(s.intake, 'Not given') as intake,
      coalesce(u.name, 'Not assigned') as counsellor, s.stage, s.lost_reason, s.created_at,
      greatest(
        coalesce((select max(array_position(array['new','contacted','counselling','applied','enrolled'], h.to_stage)) from stage_history h where h.student_id = s.id), 1),
        coalesce(array_position(array['new','contacted','counselling','applied','enrolled'], s.stage), 1)
      ) as reach,
      (select extract(epoch from min(i.created_at) - s.created_at) / 60 from interactions i
        where i.student_id = s.id and i.direction = 'out' and i.channel <> 'note')::float8 as first_reply
    from students s left join users u on u.id = s.owner_id
    where ${scoped} and ${period}`;
  const weekly = await sql<{ week: Date; n: number }[]>`
    with w as (
      select generate_series(
        date_trunc('week', now() at time zone 'Asia/Kolkata') - interval '11 weeks',
        date_trunc('week', now() at time zone 'Asia/Kolkata'), interval '1 week') as wk
    )
    select (w.wk at time zone 'Asia/Kolkata') as week, count(s.id)::int as n
    from w left join students s on date_trunc('week', s.created_at at time zone 'Asia/Kolkata') = w.wk and ${scoped}
    group by w.wk order by w.wk`;

  const teams = user.role === "manager" ? (await sql<{ name: string }[]>`select name from teams order by name`).map((t) => t.name) : [];
  const courses = await sql<{ v: string }[]>`select distinct course as v from students s where (${teamId}::uuid is null or s.team_id = ${teamId}) order by 1`;
  const sources = await sql<{ v: string }[]>`select distinct source as v from students s where (${teamId}::uuid is null or s.team_id = ${teamId}) order by 1`;

  const result = buildAnalytics(facts.map((x) => ({ ...x, reach: Number(x.reach), first_reply: x.first_reply === null ? null : Number(x.first_reply) })), weekly, { measure: f.measure, group: f.group });
  return {
    body: {
      ...result,
      filters: { teams, courses: courses.map((c) => c.v), sources: sources.map((c) => c.v), teamName: user.role === "lead" ? user.teamName : null },
    },
    log: { action, detail: { period: f.period, measure: f.measure, view: f.group } },
  };
}, { roles: ["lead", "manager"] });
