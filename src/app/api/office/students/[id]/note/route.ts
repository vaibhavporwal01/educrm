import { z } from "zod";
import crypto from "node:crypto";
import { withOffice, Refusal } from "@/lib/gate";
import { scopedStudent } from "@/lib/office-student";
import { containsContact } from "@/lib/seal";

export const runtime = "nodejs";
const Body = z.object({ text: z.string().trim().min(1).max(1000) });

/** Internal note on the timeline. Never sent to the student. Can't hold a phone number or email. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  await scopedStudent(ctx, id, "add_note");
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "add_note", studentId: id });
  if (containsContact(p.data.text)) return { status: 422, body: { error: "contact_in_text", message: "Notes can't contain phone numbers or emails. Contacts stay sealed in the record." }, log: null };
  const [ix] = await ctx.sql<{ id: string }[]>`insert into interactions (student_id, channel, direction, author_user_id, body_redacted, meta, provider_msg_id)
    values (${id}, 'note', 'internal', ${ctx.user.id}, ${p.data.text}, '{}'::jsonb, ${"note-" + crypto.randomUUID()}) returning id`;
  return { body: { ok: true, id: ix.id }, log: { action: "add_note", studentId: id } };
});
