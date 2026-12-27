import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { studentScope, UUID_RE } from "@/lib/scope";
import { loadTarget } from "@/lib/team";

export const runtime = "nodejs";

const Body = z.object({ studentId: z.string().regex(UUID_RE), counsellorId: z.string(), reason: z.string().trim().min(3).max(200) });

/** Moves a student, and their open follow-ups, to another counsellor. Needs a reason; the old owner stays in history. */
export const POST = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const action = "reassign_student";
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "needs_reason" } }, { message: "Say why you are moving this student." });
  const { studentId, counsellorId, reason } = p.data;
  const [s] = await sql<{ id: string; owner_id: string | null }[]>`
    select s.id, s.owner_id from students s where s.id = ${studentId} and ${studentScope(sql, user)}`;
  if (!s) throw new Refusal("not_found", { action, studentId, detail: { reason: "out_of_scope_or_missing" } });
  const c = await loadTarget(sql, user, counsellorId, action, studentId);
  if (s.owner_id === c.id) throw new Refusal("bad_request", { action, studentId, detail: { reason: "same_owner" } }, { message: `${c.name} already has this student.` });
  const moved = await sql.begin(async (tx) => {
    await tx`update students set owner_id = ${c.id}, team_id = ${c.team_id}, assigned_reason = ${`Reassigned: ${reason}`} where id = ${studentId}`;
    const f = await tx`update follow_ups set owner_id = ${c.id} where student_id = ${studentId} and done_at is null returning id`;
    await tx`update users set last_assigned_at = now() where id = ${c.id}`;
    await tx`insert into assignment_history (student_id, from_user, to_user, by_user, reason) values (${studentId}, ${s.owner_id}, ${c.id}, ${user.id}, ${reason})`;
    return f.length;
  });
  return { body: { ok: true, counsellor: c.name, followUpsMoved: moved }, log: { action, studentId, detail: { to: c.name, reason, followUpsMoved: moved } } };
}, { roles: ["lead", "manager"] });
