import "server-only";
import type postgres from "postgres";
import { decryptContactForGateway } from "../contacts";
import { containsContact, OUTBOUND_BLOCK_MESSAGE } from "../seal";
import { ADAPTERS } from "./adapters";

export type OutChannel = "whatsapp" | "sms" | "email" | "webchat";

export type SendRefusal =
  | { code: "no_consent"; message: string }
  | { code: "contact_in_message"; message: string }
  | { code: "template_required"; message: string }
  | { code: "no_contact"; message: string }
  | { code: "empty"; message: string };

const IST = 330 * 60000;

/** 21:00 to 09:00 IST is quiet. */
export function inQuietHours(d = new Date()): boolean {
  const h = new Date(d.getTime() + IST).getUTCHours();
  return h >= 21 || h < 9;
}

/** The next 9:00 AM IST after d. */
export function nextNineAm(d = new Date()): Date {
  const t = new Date(d.getTime() + IST);
  const base = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), 9, 0) - IST;
  return new Date(base > d.getTime() ? base : base + 86400000);
}

export type Rules = {
  consent: boolean;
  whatsappOpen: boolean;
  lastInboundAt: Date | null;
  quiet: boolean;
  recentInbound: boolean;
  reviewerMode: boolean;
};

export async function rulesFor(sql: postgres.Sql, studentId: string, reviewerMode: boolean): Promise<Rules> {
  const [r] = await sql<{ consent_status: string; last_wa: Date | null; last_in: Date | null }[]>`
    select s.consent_status,
      (select max(created_at) from interactions i where i.student_id = s.id and i.channel = 'whatsapp' and i.direction = 'in') as last_wa,
      (select max(created_at) from interactions i where i.student_id = s.id and i.direction = 'in' and i.channel <> 'call') as last_in
    from students s where s.id = ${studentId}`;
  const now = Date.now();
  return {
    consent: r?.consent_status === "given",
    whatsappOpen: !!r?.last_wa && now - r.last_wa.getTime() < 24 * 3600000,
    lastInboundAt: r?.last_in ?? null,
    quiet: inQuietHours(),
    recentInbound: !!r?.last_in && now - r.last_in.getTime() < 15 * 60000,
    reviewerMode,
  };
}

export function fillTemplate(body: string, student: { name: string; course: string }) {
  return body.replace(/\{name\}/g, student.name.split(" ")[0]).replace(/\{course\}/g, student.course);
}

export type SendResult = { ok: true; interactionId: string; heldUntil: Date | null; note: string | null } | { ok: false; refusal: SendRefusal };

/**
 * The only place a full contact is decrypted: picks the destination, hands the message to the (simulated) provider,
 * and saves the outbound message. The decrypted value never leaves this function.
 */
export async function sendMessage(sql: postgres.Sql, opts: {
  studentId: string; userId: string; channel: OutChannel; text?: string; templateId?: string; reviewerMode: boolean;
}): Promise<SendResult> {
  const [s] = await sql<{ id: string; name: string; course: string; consent_status: string }[]>`select id, name, course, consent_status from students where id = ${opts.studentId}`;
  const rules = await rulesFor(sql, opts.studentId, opts.reviewerMode);
  if (!rules.consent) return { ok: false, refusal: { code: "no_consent", message: "This student hasn't agreed to be contacted, or stopped contact. Nothing was sent." } };

  let text = (opts.text ?? "").trim();
  let template: { id: string; name: string } | null = null;
  if (opts.templateId) {
    const [t] = await sql<{ id: string; name: string; body: string; channel: string }[]>`select id, name, body, channel from templates where id = ${opts.templateId}`;
    if (!t || t.channel !== opts.channel) return { ok: false, refusal: { code: "template_required", message: "Pick a template for this channel." } };
    text = fillTemplate(t.body, s);
    template = { id: t.id, name: t.name };
  }
  if (!text) return { ok: false, refusal: { code: "empty", message: "Write a message first." } };
  if (text.length > 2000) return { ok: false, refusal: { code: "empty", message: "Keep the message under 2,000 characters." } };
  if (containsContact(text)) return { ok: false, refusal: { code: "contact_in_message", message: OUTBOUND_BLOCK_MESSAGE } };
  if (opts.channel === "sms" && !template) return { ok: false, refusal: { code: "template_required", message: "SMS uses registered templates only. Pick a template." } };
  if (opts.channel === "whatsapp" && !rules.whatsappOpen && !template) return { ok: false, refusal: { code: "template_required", message: "24 hours have passed. Pick a template." } };

  // Quiet hours: hold until 9:00 AM, unless replying to a message from the last 15 minutes. Reviewer mode lets it through with a note.
  let heldUntil: Date | null = null;
  let note: string | null = null;
  if (rules.quiet && !rules.recentInbound) {
    if (opts.reviewerMode) note = "Quiet hours (9 PM to 9 AM). Sent anyway because reviewer mode is on.";
    else heldUntil = nextNineAm();
  }

  let providerMsgId: string;
  let to: string | null = null;
  if (opts.channel === "webchat") {
    providerMsgId = "webchat-" + crypto.randomUUID();
  } else {
    const kind = opts.channel === "email" ? "email" : "phone";
    const [c] = await sql<{ enc_value: string; masked: string }[]>`
      select enc_value, masked from contact_points where student_id = ${s.id} and kind = ${kind} and not bad
      order by (label in ('Mobile', 'Email')) desc, created_at limit 1`;
    if (!c) return { ok: false, refusal: { code: "no_contact", message: kind === "email" ? "There is no email for this student." : "There is no working mobile for this student." } };
    const contact = decryptContactForGateway(c.enc_value);
    const r = await ADAPTERS[opts.channel].send(contact, text);
    providerMsgId = r.providerMsgId;
    to = c.masked;
  }

  const meta: Record<string, unknown> = { simulated: true };
  if (to) meta.to = to;
  if (template) meta.template = template.name;
  if (heldUntil) meta.held_until = heldUntil.toISOString();
  if (note) meta.note = note;
  const [ix] = await sql<{ id: string }[]>`
    insert into interactions (student_id, channel, direction, author_user_id, body_redacted, meta, provider_msg_id)
    values (${s.id}, ${opts.channel}, 'out', ${opts.userId}, ${text}, ${sql.json(meta as never)}, ${providerMsgId}) returning id`;
  await sql`update students set waiting_since = null, last_contact_at = now(), last_contact_channel = ${opts.channel},
    stage = case when stage = 'new' then 'contacted' else stage end where id = ${s.id}`;
  await sql`insert into stage_history (student_id, from_stage, to_stage, by_user, reason)
    select ${s.id}, 'new', 'contacted', ${opts.userId}, 'First reply' where exists (select 1 from stage_history where student_id = ${s.id})
      and not exists (select 1 from stage_history where student_id = ${s.id} and to_stage <> 'new')`;
  return { ok: true, interactionId: ix.id, heldUntil, note };
}
