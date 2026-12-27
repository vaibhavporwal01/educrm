import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { scopedStudent } from "@/lib/office-student";
import { sendMessage } from "@/lib/gateway/send";
import { UUID_RE } from "@/lib/scope";

export const runtime = "nodejs";
const Body = z.object({ channel: z.enum(["whatsapp", "sms", "email", "webchat"]), text: z.string().max(2000).optional(), templateId: z.string().regex(UUID_RE).optional() });
const LABEL = { whatsapp: "WhatsApp", sms: "SMS", email: "email", webchat: "web chat" } as const;

/** Send from the desk composer. Consent, contact-detail block, 24-hour and template rules, quiet hours: all checked here. */
export const POST = withOffice<{ id: string }>(async (ctx, { id }) => {
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "send_message", studentId: id });
  await scopedStudent(ctx, id, "send_message");
  const r = await sendMessage(ctx.sql, { studentId: id, userId: ctx.user.id, channel: p.data.channel, text: p.data.text, templateId: p.data.templateId, reviewerMode: env.reviewerMode() });
  if (!r.ok) {
    return { status: 422, body: { error: r.refusal.code, message: r.refusal.message }, log: { action: `send_${p.data.channel}`, studentId: id, detail: { refused: r.refusal.code } } };
  }
  return {
    body: { ok: true, interactionId: r.interactionId, heldUntil: r.heldUntil, note: r.note },
    log: { action: `send_${p.data.channel}`, studentId: id, detail: { held: !!r.heldUntil, label: `Sent ${LABEL[p.data.channel]}` } },
  };
});
