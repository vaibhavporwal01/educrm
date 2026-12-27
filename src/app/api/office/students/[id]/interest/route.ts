import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { scopedStudent } from "@/lib/office-student";

export const runtime = "nodejs";
const Body = z.object({ interest: z.enum(["high", "medium", "low"]).nullable() });

/** Set how interested the student seems: high, medium, low, or not set. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  await scopedStudent(ctx, id, "set_interest");
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "set_interest", studentId: id });
  await ctx.sql`update students set interest = ${p.data.interest} where id = ${id}`;
  return { body: { ok: true }, log: { action: "set_interest", studentId: id, detail: { interest: p.data.interest } } };
});
