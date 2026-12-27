import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { scopedStudent } from "@/lib/office-student";
import { publicCall, startCall } from "@/lib/calls";

export const runtime = "nodejs";
const Body = z.object({ kind: z.enum(["call", "video"]) });

/** Press Call or Video: the gateway rings the student's phone. Staff never see the number. Simulated, no audio. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "start_call", studentId: id });
  await scopedStudent(ctx, id, "start_call");
  const r = await startCall(ctx.sql, { studentId: id, userId: ctx.user.id, kind: p.data.kind, reviewerMode: env.reviewerMode() });
  if (!r.ok) return { status: 422, body: { error: r.code, message: r.message }, log: { action: `start_${p.data.kind}`, studentId: id, detail: { refused: r.code } } };
  return { body: { call: publicCall(r.call), note: r.note }, log: { action: `start_${p.data.kind}`, studentId: id } };
});
