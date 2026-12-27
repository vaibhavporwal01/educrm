import { withOffice, Refusal } from "@/lib/gate";
import { studentScope } from "@/lib/scope";
import { ACTION_GROUPS, REGISTER_PAGE, RegisterQuery, registerScope } from "@/lib/register";

export const runtime = "nodejs";

type Row = {
  id: string; at: Date; actor: string | null; actor_role: string | null; action: string; outcome: string; detail: Record<string, unknown>;
  student_id: string | null; student: string | null; device: string | null; total: number;
};

/** The access register, 25 entries a page. Student names only for students the reader may see. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const action = "list_register";
  const p = RegisterQuery.safeParse(Object.fromEntries([...url.searchParams].filter(([, v]) => v !== "")));
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "bad_query" } });
  const f = p.data;
  const conds = [registerScope(sql, user)];
  if (f.person) conds.push(sql`a.actor_id = ${f.person}`);
  if (f.result) conds.push(sql`a.outcome = ${f.result}`);
  if (f.action === "messages") conds.push(sql`(a.action like 'send%' or a.action like 'call%' or a.action like 'video%')`);
  else if (f.action) conds.push(sql`a.action = any(${ACTION_GROUPS[f.action] as unknown as string[]})`);
  if (f.q) {
    const digits = f.q.replace(/[,\s]/g, "");
    if (/^\d{1,12}$/.test(digits)) conds.push(sql`a.id = ${digits}`);
    else {
      const like = "%" + f.q.replace(/[\\%_]/g, (m) => "\\" + m) + "%";
      conds.push(sql`a.student_id in (select s.id from students s where s.name ilike ${like} and ${studentScope(sql, user)})`);
    }
  }
  const where = conds.reduce((a, c) => sql`${a} and ${c}`);
  const offset = (f.page - 1) * REGISTER_PAGE;
  const rows = await sql<Row[]>`
    select a.id, a.at, u.name as actor, a.actor_role, a.action, a.outcome, a.detail, a.student_id,
      (select s.name from students s where s.id = a.student_id and ${studentScope(sql, user)}) as student,
      d.label as device, count(*) over ()::int as total
    from access_log a left join users u on u.id = a.actor_id left join devices d on d.id = a.device_id
    where ${where}
    order by a.id desc limit ${REGISTER_PAGE} offset ${offset}`;
  const total = rows[0]?.total ?? (offset > 0 ? (await sql<{ n: number }[]>`select count(*)::int n from access_log a where ${where}`)[0].n : 0);
  const people = user.role === "counsellor" ? [] : await sql<{ id: string; name: string }[]>`
    select id, name from users where active and (${user.role === "manager"} or team_id = ${user.teamId}) order by name`;
  // Only these detail fields leave the server; never IPs or other students' details.
  const SAFE = ["code", "count", "reason", "from", "to", "stage", "view", "label", "simulated", "ok", "checked", "period", "availability", "who"];
  return {
    body: {
      rows: rows.map((r) => ({
        id: Number(r.id), at: r.at, person: r.actor, role: r.actor_role, action: r.action, outcome: r.outcome,
        detail: Object.fromEntries(Object.entries(r.detail ?? {}).filter(([k]) => SAFE.includes(k))),
        student: r.student_id ? (r.student ?? "Not on your list") : null, device: r.device,
      })),
      total, page: f.page, pageSize: REGISTER_PAGE, people,
      scope: user.role === "manager" ? "all" : user.role === "lead" ? "team" : "own",
    },
    log: { action, detail: { count: rows.length } },
  };
});
