import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { studentScope, UUID_RE } from "@/lib/scope";
import { firstName } from "@/lib/present";
import { loadTarget, suggestCounsellor } from "@/lib/team";

export const runtime = "nodejs";

const Body = z.object({ studentId: z.string().regex(UUID_RE), counsellorId: z.string() });

/** Gives a waiting student to a counsellor. Only students nobody owns yet. */
export const POST = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const action = "assign_student";
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "bad_body" } });
  const { studentId, counsellorId } = p.data;
  const [s] = await sql<{ id: string; owner_id: string | null; language: string; team_id: string | null }[]>`
    select s.id, s.owner_id, s.language, s.team_id from students s where s.id = ${studentId} and ${studentScope(sql, user)}`;
  if (!s) throw new Refusal("not_found", { action, studentId, detail: { reason: "out_of_scope_or_missing" } });
  if (s.owner_id) throw new Refusal("bad_request", { action, studentId, detail: { reason: "already_assigned" } }, { message: "Someone already has this student. Use Reassign instead." });
  const c = await loadTarget(sql, user, counsellorId, action, studentId);
  const suggestion = await suggestCounsellor(sql, c.team_id, s.language);
  const reason = suggestion?.id === c.id ? suggestion.reason : `Assigned by ${firstName(user.name)}${c.languages.includes(s.language) ? `, speaks ${s.language}` : ""}`;
  const done = await sql.begin(async (tx) => {
    const r = await tx`update students set owner_id = ${c.id}, team_id = ${c.team_id}, assigned_reason = ${reason}
      where id = ${studentId} and owner_id is null returning id`;
    if (!r.length) return false;
    await tx`update users set last_assigned_at = now() where id = ${c.id}`;
    await tx`insert into assignment_history (student_id, from_user, to_user, by_user, reason) values (${studentId}, null, ${c.id}, ${user.id}, ${reason})`;
    return true;
  });
  if (!done) throw new Refusal("bad_request", { action, studentId, detail: { reason: "already_assigned" } }, { message: "Someone already has this student. Use Reassign instead." });
  return { body: { ok: true, counsellor: c.name, reason }, log: { action, studentId, detail: { to: c.name } } };
}, { roles: ["lead", "manager"] });
