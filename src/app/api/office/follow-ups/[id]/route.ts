import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { UUID_RE } from "@/lib/scope";
import { scopedStudent } from "@/lib/office-student";
import { syncNextStep } from "@/lib/followups";

export const runtime = "nodejs";
const Body = z.object({ action: z.enum(["done", "reopen"]) });

/** Mark a follow-up done, or open it again. Only for a student the caller may see. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const p = Body.safeParse(ctx.body);
  if (!UUID_RE.test(id) || !p.success) throw new Refusal("bad_request", { action: "follow_up" });
  const [f] = await ctx.sql<{ student_id: string }[]>`select student_id from follow_ups where id = ${id}`;
  if (!f) throw new Refusal("not_found", { action: "follow_up" });
  await scopedStudent(ctx, f.student_id, "follow_up");
  await ctx.sql`update follow_ups set done_at = ${p.data.action === "done" ? ctx.sql`now()` : null} where id = ${id}`;
  await syncNextStep(ctx.sql, f.student_id);
  return { body: { ok: true }, log: { action: p.data.action === "done" ? "follow_up_done" : "follow_up_reopened", studentId: f.student_id } };
}, { roles: ["counsellor", "lead"] });
