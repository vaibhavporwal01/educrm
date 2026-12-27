import { withOffice, Refusal } from "@/lib/gate";
import { studentScope } from "@/lib/scope";
import { MoveBody } from "@/lib/pipeline";

export const runtime = "nodejs";

/** Moves a student to another stage. Lost needs one of the fixed reasons. Every move is kept in stage_history. */
export const POST = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const action = "change_stage";
  const p = MoveBody.safeParse(ctx.body);
  if (!p.success) {
    const lostNoReason = p.error.issues.some((i) => i.message === "lost_needs_reason");
    throw new Refusal("bad_request", { action, detail: { reason: lostNoReason ? "lost_needs_reason" : "bad_body" } },
      lostNoReason ? { message: "Pick a reason before marking a student as lost." } : {});
  }
  const { studentId, to, reason, note } = p.data;
  const result = await sql.begin(async (tx) => {
    const [s] = await tx<{ stage: string }[]>`
      select s.stage from students s where s.id = ${studentId} and ${studentScope(tx as unknown as typeof sql, user)} for update`;
    if (!s) return null;
    if (s.stage === to) return { from: s.stage, same: true };
    const why = to === "lost" ? reason! : note || null;
    await tx`update students set stage = ${to}, lost_reason = ${to === "lost" ? reason! : null},
      waiting_since = case when ${to === "lost"} then null else waiting_since end where id = ${studentId}`;
    await tx`insert into stage_history (student_id, from_stage, to_stage, by_user, reason) values (${studentId}, ${s.stage}, ${to}, ${user.id}, ${why})`;
    return { from: s.stage, same: false };
  });
  if (!result) throw new Refusal("not_found", { action, studentId, detail: { reason: "out_of_scope_or_missing" } });
  return {
    body: { ok: true, from: result.from, to, unchanged: result.same },
    log: result.same ? null : { action, studentId, detail: { from: result.from, to, ...(reason ? { reason } : {}) } },
  };
});
