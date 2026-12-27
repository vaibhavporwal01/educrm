import "server-only";
import { Refusal, type OfficeCtx } from "./gate";
import { studentScope, UUID_RE } from "./scope";

/** Loads a student the caller may see, or refuses with 404 and a register entry. */
export async function scopedStudent(ctx: OfficeCtx, id: string, action: string) {
  if (!UUID_RE.test(id)) throw new Refusal("not_found", { action });
  const [s] = await ctx.sql<{ id: string; name: string; course: string; owner_id: string | null; team_id: string | null; stage: string }[]>`
    select s.id, s.name, s.course, s.owner_id, s.team_id, s.stage from students s where s.id = ${id} and ${studentScope(ctx.sql, ctx.user)}`;
  if (!s) throw new Refusal("not_found", { action, studentId: id, detail: { reason: "out_of_scope_or_missing" } });
  return s;
}
