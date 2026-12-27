import "server-only";
import type postgres from "postgres";
import { lookupHash, prepareContact } from "../contacts";
import { sealText } from "../seal";
import { allocate, detectLanguage } from "./allocate";

export type IngestChannel = "whatsapp" | "sms" | "email" | "call" | "video" | "webchat" | "form" | "walkin";

export type IngestInput = {
  channel: IngestChannel;
  providerMsgId: string | null;
  from: { phone?: string; email?: string; name?: string };
  text?: string;
  meta?: Record<string, unknown>;
  at?: Date;
  /** For the form, walk-in and web chat: details given with the enquiry. */
  profile?: {
    course?: string; language?: string; city?: string; preferredChannel?: string; bestTime?: string; intake?: string; lastExam?: string;
    consent?: boolean; under18?: boolean; guardianName?: string; guardianRelation?: string; guardianPhone?: string; source?: string;
  };
  /** Walk-in on a shared family phone: always make a new student. */
  forceNew?: boolean;
  /** Known student (web chat after the first message, from a signed chat token). Skips matching. */
  toStudentId?: string;
  /** Who saved it (walk-in front desk). */
  authorUserId?: string | null;
  /** Set when a reply is expected from staff. Default: true for inbound messages. */
  needsReply?: boolean;
};

export type IngestResult = { duplicate: boolean; studentId: string; interactionId: string | null; created: boolean; shared: boolean; possibleDuplicate: boolean };

const SOURCE: Record<IngestChannel, string> = {
  whatsapp: "WhatsApp", sms: "SMS", email: "Email", call: "Call", video: "Call", webchat: "Web chat", form: "Enquiry form", walkin: "Walk-in",
};
export const NOTICE_VERSION = "2026-12";

/** The one pipeline every inbound event goes through: idempotency, match, create and allocate, seal, save, waiting, reopen. */
export async function ingest(sql: postgres.Sql, ev: IngestInput): Promise<IngestResult> {
  const at = ev.at ?? new Date();
  if (ev.providerMsgId) {
    const [dup] = await sql<{ id: string; student_id: string }[]>`select id, student_id from interactions where channel = ${ev.channel} and provider_msg_id = ${ev.providerMsgId}`;
    if (dup) return { duplicate: true, studentId: dup.student_id, interactionId: dup.id, created: false, shared: false, possibleDuplicate: false };
  }

  return sql.begin(async (tx) => {
    const phoneHash = ev.from.phone ? lookupHash("phone", ev.from.phone) : null;
    const emailHash = ev.from.email ? lookupHash("email", ev.from.email) : null;
    const byHash = async (h: string | null) => h ? tx<{ id: string; owner_id: string | null; team_id: string | null; name: string }[]>`
      select s.id, s.owner_id, s.team_id, s.name from students s
      where exists (select 1 from contact_points c where c.student_id = s.id and c.value_hash = ${h})
      order by s.last_contact_at desc nulls last, s.created_at desc` : [];
    const known = ev.toStudentId ? await tx<{ id: string; owner_id: string | null; team_id: string | null; name: string }[]>`select id, owner_id, team_id, name from students where id = ${ev.toStudentId}` : [];
    const phoneMatches = known.length ? known : ev.forceNew ? [] : await byHash(phoneHash);
    const emailMatches = known.length || ev.forceNew ? [] : await byHash(emailHash);

    let studentId: string;
    let created = false;
    let possibleDuplicate = false;
    const shared = phoneMatches.length > 1;
    if (phoneMatches.length) {
      studentId = phoneMatches[0].id;
      if (emailMatches.length && !emailMatches.some((m) => m.id === studentId)) {
        possibleDuplicate = true;
        await tx`insert into alerts (kind, severity, team_id, detail) values ('possible_duplicate', 'warning', ${phoneMatches[0].team_id},
          ${`Possible duplicate: ${phoneMatches[0].name} and ${emailMatches[0].name} share a contact.`})`;
      }
    } else if (emailMatches.length) {
      studentId = emailMatches[0].id;
    } else {
      const p = ev.profile ?? {};
      const language = p.language ?? detectLanguage(ev.text);
      const a = await allocate(tx, language);
      const explicit = ev.channel === "form" || ev.channel === "walkin" || ev.channel === "webchat";
      const consentGiven = explicit ? !!p.consent : true; // Writing to us first counts as asking to be contacted back on that channel.
      const [s] = await tx<{ id: string }[]>`
        insert into students (name, course, language, city, source, stage, team_id, owner_id, assigned_reason, consent_status, consent_at, consent_channels,
          notice_version, under_18, guardian_name, guardian_relation, preferred_channel, best_time, intake, last_exam, created_at, last_contact_at, last_contact_channel)
        values (${(ev.from.name ?? "").trim() || "New student"}, ${p.course ?? "Not decided"}, ${language}, ${p.city ?? null}, ${p.source ?? SOURCE[ev.channel]}, 'new',
          ${a.teamId}, ${a.ownerId}, ${a.reason}, ${consentGiven ? "given" : "none"}, ${consentGiven ? at : null},
          ${consentGiven ? (explicit ? ["whatsapp", "sms", "email", "call", "webchat"] : [ev.channel]) : []},
          ${explicit ? NOTICE_VERSION : "inbound-first-contact"}, ${!!p.under18}, ${p.guardianName ?? null}, ${p.guardianRelation ?? null},
          ${p.preferredChannel ?? (ev.channel === "form" || ev.channel === "walkin" ? null : ev.channel)}, ${p.bestTime ?? null}, ${p.intake ?? "July 2027"}, ${p.lastExam ?? null},
          ${at}, ${at}, ${ev.channel})
        returning id`;
      studentId = s.id;
      created = true;
      await tx`insert into stage_history (student_id, from_stage, to_stage, reason, at) values (${studentId}, null, 'new', ${a.ownerId ? a.reason : "Waiting to be assigned"}, ${at})`;
      if (!a.ownerId) {
        await tx`insert into alerts (kind, severity, team_id, detail) values ('unassigned', 'info', ${a.teamId}, ${`New enquiry waiting to be assigned: no counsellor free who speaks ${language}.`})`;
      }
      if (p.guardianPhone) {
        await addContact(tx, studentId, "phone", p.guardianPhone, p.guardianRelation ?? "Parent");
      }
    }

    // Keep any contact we didn't have yet, so later messages on other channels find the same student.
    if (ev.from.phone && !(await tx`select 1 from contact_points where student_id = ${studentId} and value_hash = ${phoneHash}`).length) {
      await addContact(tx, studentId, "phone", ev.from.phone, "Mobile");
    }
    if (ev.from.email && !(await tx`select 1 from contact_points where student_id = ${studentId} and value_hash = ${emailHash}`).length) {
      await addContact(tx, studentId, "email", ev.from.email, "Email");
    }

    // Seal numbers and emails typed inside the message.
    const sealed = ev.text ? sealText(ev.text) : { text: "", found: [] };
    for (const f of sealed.found) {
      const h = lookupHash(f.kind, f.value);
      if (!(await tx`select 1 from contact_points where student_id = ${studentId} and value_hash = ${h}`).length) {
        await addContact(tx, studentId, f.kind, f.value, f.kind === "phone" ? "From a message" : "Email from a message");
      }
    }

    const meta: Record<string, unknown> = { ...(ev.meta ?? {}) };
    if (shared) meta.shared_number = true;
    if (possibleDuplicate) meta.possible_duplicate = true;
    const direction = "in";
    const [ix] = await tx<{ id: string }[]>`
      insert into interactions (student_id, channel, direction, author_user_id, body_redacted, meta, provider_msg_id, created_at)
      values (${studentId}, ${ev.channel}, ${direction}, ${ev.authorUserId ?? null}, ${sealed.text}, ${tx.json(meta as never)}, ${ev.providerMsgId}, ${at})
      on conflict (channel, provider_msg_id) do nothing returning id`;
    if (!ix) return { duplicate: true, studentId, interactionId: null, created, shared, possibleDuplicate };

    const needsReply = ev.needsReply ?? true;
    await tx`update students set last_contact_at = ${at}, last_contact_channel = ${ev.channel},
      waiting_since = case when ${needsReply} then coalesce(waiting_since, ${at}) else waiting_since end
      where id = ${studentId}`;
    // Reopen a lost student who writes again.
    const [st] = await tx<{ stage: string }[]>`select stage from students where id = ${studentId}`;
    if (st.stage === "lost") {
      const [prev] = await tx<{ from_stage: string | null }[]>`select from_stage from stage_history where student_id = ${studentId} and to_stage = 'lost' order by at desc limit 1`;
      const back = prev?.from_stage && prev.from_stage !== "enrolled" ? prev.from_stage : "contacted";
      await tx`update students set stage = ${back}, lost_reason = null where id = ${studentId}`;
      await tx`insert into stage_history (student_id, from_stage, to_stage, reason) values (${studentId}, 'lost', ${back}, 'Wrote again, reopened')`;
    }
    return { duplicate: false, studentId, interactionId: ix.id, created, shared, possibleDuplicate };
  }) as Promise<IngestResult>;
}

export async function addContact(sql: postgres.Sql | postgres.TransactionSql, studentId: string, kind: "phone" | "email", value: string, label: string) {
  const c = prepareContact(kind, value);
  await sql`insert into contact_points (student_id, kind, label, enc_value, value_hash, masked, last3)
    values (${studentId}, ${kind}, ${label}, ${c.enc_value}, ${c.value_hash}, ${c.masked}, ${c.last3})`;
}
