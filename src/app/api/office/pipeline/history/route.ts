import { withOffice, Refusal } from "@/lib/gate";
import { studentScope, UUID_RE } from "@/lib/scope";
import { firstName } from "@/lib/present";

export const runtime = "nodejs";

/** Stage and owner history of one student. No messages and no contacts. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const action = "view_history";
  const id = url.searchParams.get("student") ?? "";
  if (!UUID_RE.test(id)) throw new Refusal("not_found", { action });
  const [s] = await sql<{ id: string; name: string; stage: string; lost_reason: string | null; owner: string | null }[]>`
    select s.id, s.name, s.stage, s.lost_reason, u.name as owner from students s left join users u on u.id = s.owner_id
    where s.id = ${id} and ${studentScope(sql, user)}`;
  if (!s) throw new Refusal("not_found", { action, studentId: id, detail: { reason: "out_of_scope_or_missing" } });
  const stages = await sql<{ from_stage: string | null; to_stage: string; reason: string | null; at: Date; by: string | null }[]>`
    select h.from_stage, h.to_stage, h.reason, h.at, u.name as by from stage_history h left join users u on u.id = h.by_user
    where h.student_id = ${id} order by h.at desc, h.id desc limit 30`;
  const owners = await sql<{ from_name: string | null; to_name: string | null; by: string | null; reason: string; at: Date }[]>`
    select f.name as from_name, t.name as to_name, b.name as by, a.reason, a.at from assignment_history a
    left join users f on f.id = a.from_user left join users t on t.id = a.to_user left join users b on b.id = a.by_user
    where a.student_id = ${id} order by a.at desc limit 20`;
  return {
    body: {
      student: { id: s.id, name: s.name, stage: s.stage, lostReason: s.lost_reason, owner: s.owner },
      stages: stages.map((h) => ({ from: h.from_stage, to: h.to_stage, reason: h.reason, at: h.at, by: h.by ? firstName(h.by) : null })),
      owners: owners.map((o) => ({ from: o.from_name, to: o.to_name, by: o.by ? firstName(o.by) : null, reason: o.reason, at: o.at })),
    },
    log: { action, studentId: id },
  };
});
