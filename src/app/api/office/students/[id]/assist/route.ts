import { withOffice } from "@/lib/gate";
import { scopedStudent } from "@/lib/office-student";
import { assist } from "@/lib/assist";
import { hit, tooMany } from "@/lib/proof";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Summary, next step and draft reply, only on click. Groq sees redacted text; the counsellor always sends. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  await scopedStudent(ctx, id, "ai_assist");
  if (await tooMany(ctx.sql, `ai:${ctx.user.id}`, 20, 10)) {
    return { status: 429, body: { error: "rate_limited", message: "That's a lot of drafts. Try again in a few minutes." }, log: { action: "ai_assist", studentId: id, detail: { refused: "rate_limited" } } };
  }
  await hit(ctx.sql, `ai:${ctx.user.id}`);
  const r = await assist(ctx.sql, id, ctx.user.name);
  return { body: r, log: { action: "ai_assist", studentId: id, detail: { source: r.source, reason: r.reason } } };
});
