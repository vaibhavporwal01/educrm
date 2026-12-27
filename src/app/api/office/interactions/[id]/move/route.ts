import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { UUID_RE } from "@/lib/scope";
import { scopedStudent } from "@/lib/office-student";

export const runtime = "nodejs";
const Body = z.object({ toStudentId: z.string().regex(UUID_RE) });

/** Families share phones. Moves a message from a shared number to the sibling it was really from. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const p = Body.safeParse(ctx.body);
  if (!UUID_RE.test(id) || !p.success) throw new Refusal("bad_request", { action: "move_message" });
  const [ix] = await ctx.sql<{ id: string; student_id: string; direction: string }[]>`select id, student_id, direction from interactions where id = ${id}`;
  if (!ix) throw new Refusal("not_found", { action: "move_message" });
  await scopedStudent(ctx, ix.student_id, "move_message");
  await scopedStudent(ctx, p.data.toStudentId, "move_message");
  const share = await ctx.sql`select 1 from contact_points a join contact_points b on a.value_hash = b.value_hash
    where a.student_id = ${ix.student_id} and b.student_id = ${p.data.toStudentId} and a.kind = 'phone'`;
  if (!share.length || ix.direction !== "in") throw new Refusal("not_allowed", { action: "move_message", studentId: ix.student_id });
  await ctx.sql`update interactions set student_id = ${p.data.toStudentId}, meta = meta - 'shared_number' || '{"moved": true}' where id = ${id}`;
  await ctx.sql`update students set waiting_since = coalesce(waiting_since, now()), last_contact_at = now() where id = ${p.data.toStudentId}`;
  return { body: { ok: true }, log: { action: "move_message", studentId: p.data.toStudentId, detail: { from: ix.student_id } } };
});
