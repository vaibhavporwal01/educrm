import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { scopedStudent } from "@/lib/office-student";
import { documentsFor } from "@/lib/followups";

export const runtime = "nodejs";
const Body = z.object({ name: z.string().max(60), status: z.enum(["pending", "received", "checked"]) });

/** Documents checklist. Ticks only: no files are uploaded or stored. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const s = await scopedStudent(ctx, id, "update_document");
  const p = Body.safeParse(ctx.body);
  if (!p.success || !documentsFor(s.course).includes(p.data.name)) throw new Refusal("bad_request", { action: "update_document", studentId: id });
  await ctx.sql`insert into documents (student_id, name, status, updated_by, at) values (${id}, ${p.data.name}, ${p.data.status}, ${ctx.user.id}, now())
    on conflict (student_id, name) do update set status = excluded.status, updated_by = excluded.updated_by, at = now()`;
  return { body: { ok: true }, log: { action: "update_document", studentId: id, detail: { name: p.data.name, status: p.data.status } } };
});
