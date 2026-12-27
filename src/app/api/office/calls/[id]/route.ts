import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { UUID_RE } from "@/lib/scope";
import { OUTCOMES, publicCall, saveOutcome, settle, type CallRow } from "@/lib/calls";
import { scopedStudent } from "@/lib/office-student";

export const runtime = "nodejs";
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("end") }),
  z.object({ action: z.literal("outcome"), outcome: z.enum(OUTCOMES), note: z.string().trim().min(1).max(300), callLaterAt: z.string().datetime().optional() }),
]);

/** End a call, then save its outcome. An outcome is required after every call. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  if (!UUID_RE.test(id)) throw new Refusal("not_found", { action: "call" });
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "call", detail: { reason: "Pick an outcome and write a one-line note." } });
  const [c0] = await ctx.sql<CallRow[]>`select * from calls where id = ${id} and user_id = ${ctx.user.id}`;
  if (!c0) throw new Refusal("not_found", { action: "call" });
  await scopedStudent(ctx, c0.student_id, "call");
  const c = await settle(ctx.sql, c0);
  if (p.data.action === "end") {
    const [u] = c.state === "ended" ? [c] : await ctx.sql<CallRow[]>`update calls set state = 'ended', ended_at = now(), ended_by = 'staff' where id = ${id} returning *`;
    return { body: { call: publicCall(u) }, log: null };
  }
  if (c.outcome) return { status: 409, body: { error: "already_saved", message: "The outcome for this call is already saved." }, log: null };
  // Enforced here, not just in the form: an unanswered call can't be saved as Connected.
  if (p.data.outcome === "Connected" && !c.answered_at) return { status: 422, body: { error: "not_answered", message: "This call wasn't answered, so it can't be saved as Connected." }, log: null };
  if (p.data.outcome === "Call later" && !p.data.callLaterAt) return { status: 422, body: { error: "need_time", message: "Pick a time to call back." }, log: null };
  const r = await saveOutcome(ctx.sql, { call: c, userId: ctx.user.id, outcome: p.data.outcome, note: p.data.note, callLaterAt: p.data.callLaterAt ? new Date(p.data.callLaterAt) : null });
  return { body: { ok: true, ...r }, log: { action: `${c.kind}_outcome`, studentId: c.student_id, detail: { outcome: r.outcome, duration_sec: r.duration } } };
});
