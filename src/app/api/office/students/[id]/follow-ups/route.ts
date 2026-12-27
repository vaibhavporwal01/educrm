import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { scopedStudent } from "@/lib/office-student";
import { containsContact } from "@/lib/seal";
import { FU_CHANNELS, syncNextStep } from "@/lib/followups";

export const runtime = "nodejs";
const Body = z.object({ what: z.string().trim().min(2).max(160), dueAt: z.string().datetime(), channel: z.enum(FU_CHANNELS) });

/** Add a follow-up. It belongs to the student's counsellor, or to you if nobody owns the student. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const s = await scopedStudent(ctx, id, "add_follow_up");
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "add_follow_up", studentId: id, detail: { reason: "Say what to do and when." } });
  if (containsContact(p.data.what)) return { status: 422, body: { error: "contact_in_text", message: "Follow-ups can't contain phone numbers or emails." }, log: null };
  const due = new Date(p.data.dueAt);
  if (due.getTime() < Date.now() - 5 * 60000 || due.getTime() > Date.now() + 180 * 86400000) return { status: 422, body: { error: "bad_time", message: "Pick a time from now up to 6 months ahead." }, log: null };
  const [f] = await ctx.sql<{ id: string }[]>`insert into follow_ups (student_id, owner_id, due_at, what, channel)
    values (${id}, ${s.owner_id ?? ctx.user.id}, ${due}, ${p.data.what}, ${p.data.channel}) returning id`;
  await syncNextStep(ctx.sql, id);
  return { body: { ok: true, id: f.id }, log: { action: "add_follow_up", studentId: id } };
}, { roles: ["counsellor", "lead"] });
