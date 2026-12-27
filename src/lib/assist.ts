import "server-only";
import type postgres from "postgres";
import { z } from "zod";
import { env } from "./env";
import { containsContact, sealText } from "./seal";
import { firstName } from "./present";
import { CHANNEL_LABEL } from "./time";

// Summary, next step and draft reply for one student, only when a counsellor clicks.
// Groq sees redacted text only. Without a key, over the daily cap, or on any error, simple rules answer instead.

export const GROQ_MODEL = "openai/gpt-oss-120b";
export const DAILY_CAP = 80;
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
const MAX_ROWS = 20;

export type AssistResult = {
  summary: string;
  nextStep: string;
  draft: string;
  source: "ai" | "cache" | "rules";
  reason: "no_key" | "daily_cap" | "error" | "unsafe_output" | "no_messages" | null;
};

type Student = {
  id: string; name: string; course: string; stage: string; language: string; interest: string | null; next_step: string | null;
  guardian_name: string | null; guardian_relation: string | null; consent_status: string; waiting_since: Date | null;
};
type Row = { id: string; channel: string; direction: string; body_redacted: string; created_at: Date; author_role: string | null; author_name: string | null };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Makes text safe to send outside: student and parent names become [student] and [parent],
 * sealed markers stay sealed, and any number or email that slipped through is sealed again.
 */
export function redactForAi(text: string, student: { name: string; guardian_name?: string | null }): string {
  let t = sealText(text).text;
  t = t.replace(/\[\[sealed:phone\]\]/g, "[number sealed]").replace(/\[\[sealed:email\]\]/g, "[email sealed]");
  const parts = (n: string | null | undefined) => (n ?? "").split(/\s+/).filter((p) => p.length > 2);
  const swap = (names: string[], tag: string) => {
    for (const n of names.sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`\\b${esc(n)}\\b`, "gi"), tag);
  };
  swap([student.name, ...parts(student.name)], "[student]");
  swap([student.guardian_name ?? "", ...parts(student.guardian_name)].filter(Boolean), "[parent]");
  // Belt and braces: long digit runs and anything shaped like an email.
  t = t.replace(/\+?\d[\d\s().-]{6,}\d/g, (m) => (m.replace(/\D/g, "").length >= 7 ? "[number sealed]" : m));
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email sealed]");
  return t;
}

const HINGLISH = /\b(hai|hain|kya|kab|kaise|mujhe|aap|nahi|kitni|kitna|chahiye|bhi|karna|kariye|batao|bataiye|milega|milegi|theek|haan|ji|lijiye|dijiye)\b/i;

/** How the student writes: Hindi script, Hinglish, or their profile language. */
export function replyStyle(student: { language: string }, rows: Row[]): "hindi" | "hinglish" | "english" | string {
  const lastIn = [...rows].reverse().find((r) => r.direction === "in" && r.body_redacted);
  if (lastIn && /[\u0900-\u097F]/.test(lastIn.body_redacted)) return "hindi";
  if (lastIn && HINGLISH.test(lastIn.body_redacted)) return "hinglish";
  if (student.language === "Hindi") return "hinglish";
  return student.language === "English" ? "english" : student.language;
}

const STYLE_TEXT: Record<string, string> = {
  hindi: "Hindi in Devanagari script",
  hinglish: "Hinglish (Hindi written in Latin letters, mixed with English, the way the student writes)",
  english: "simple Indian English",
};

export function buildPrompt(student: Student, rows: Row[]) {
  const style = replyStyle(student, rows);
  const lines = rows.map((r) => {
    const who = r.direction === "in" ? "Student" : r.direction === "internal" ? "Internal note" : r.author_role === "lead" ? "Team lead" : "Counsellor";
    const when = new Date(r.created_at.getTime() + 5.5 * 3600000).toISOString().slice(0, 16).replace("T", " ");
    const body = redactForAi(r.body_redacted, student).slice(0, 500) || "(no text)";
    return `${when} IST | ${CHANNEL_LABEL[r.channel] ?? r.channel} | ${who}: ${body}`;
  });
  const system = [
    "You help an admissions counsellor at an Indian business school reply to a prospective student.",
    "Use only the facts in the timeline. Do not invent fees, dates, scholarships or promises.",
    'Answer with JSON only: {"summary": string, "next_step": string, "draft_reply": string}.',
    "summary: at most 2 short sentences on where things stand. next_step: one short action for the counsellor.",
    `draft_reply: a message the counsellor could send next, in ${STYLE_TEXT[style] ?? style}, under 60 words, warm and plain.`,
    "Call the student [student]. Never include phone numbers, email addresses or links.",
  ].join("\n");
  const user = [
    `Course: ${student.course}. Stage: ${student.stage}. Interest: ${student.interest ?? "unknown"}.`,
    student.next_step ? `Planned next step: ${redactForAi(student.next_step, student)}` : "",
    "Timeline, oldest first:",
    ...lines,
  ].filter(Boolean).join("\n");
  return { system, user, style };
}

const AiOut = z.object({ summary: z.string().min(1).max(600), next_step: z.string().min(1).max(300), draft_reply: z.string().min(1).max(800) });

function restore(text: string, student: Student) {
  const parent = student.guardian_relation ? `your ${student.guardian_relation.toLowerCase()}` : "your parent";
  return text.replace(/\[student\]/gi, firstName(student.name)).replace(/\[parent\]/gi, parent).trim();
}

const NEXT_BY_STAGE: Record<string, string> = {
  new: "Send a first reply and ask which intake they want.",
  contacted: "Book a counselling call.",
  counselling: "Help them start the application.",
  applied: "Collect the pending documents.",
  enrolled: "Share the joining details.",
  lost: "Leave it unless they write again.",
};

/** The fallback: clear rules, same shape. */
export function rulesAssist(student: Student, rows: Row[], me: string, reason: AssistResult["reason"]): AssistResult {
  const first = firstName(student.name);
  const style = replyStyle(student, rows);
  const lastIn = [...rows].reverse().find((r) => r.direction === "in");
  const preview = lastIn ? redactForAi(lastIn.body_redacted, student).replace(/\[student\]/g, first).slice(0, 120) : "";
  const parts: string[] = [];
  parts.push(rows.length ? `${rows.length} messages and calls in this timeline.` : "No messages yet.");
  if (lastIn) parts.push(`${first} last wrote on ${CHANNEL_LABEL[lastIn.channel] ?? lastIn.channel}${preview ? `: "${preview}"` : "."}`);
  if (student.waiting_since) parts.push(`Waiting for a reply since ${new Date(student.waiting_since.getTime() + 5.5 * 3600000).toISOString().slice(11, 16)}.`);
  const nextStep = student.waiting_since ? "Reply to the last message." : student.next_step ?? NEXT_BY_STAGE[student.stage] ?? "Check in with a short message.";
  const draft =
    style === "hindi" ? `नमस्ते ${first}, मैं Northfield admissions से ${me}। आपके सवाल के लिए धन्यवाद। क्या आज बात करने का कोई सही समय है?`
      : style === "hinglish" ? `Hi ${first}, main ${me}, Northfield admissions se. Aapke message ke liye thanks. Aaj call ke liye kaunsa time theek rahega?`
        : `Hi ${first}, this is ${me} from Northfield admissions. Thanks for your message. When is a good time for a short call today?`;
  return { summary: parts.join(" "), nextStep, draft: student.consent_status === "given" ? draft : "", source: "rules", reason };
}

async function callGroq(system: string, user: string, fetchImpl: typeof fetch): Promise<z.infer<typeof AiOut>> {
  const res = await fetchImpl(GROQ_URL, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.groqKey()}` },
    body: JSON.stringify({
      model: GROQ_MODEL, temperature: 0.3, max_completion_tokens: 900, reasoning_effort: "low",
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`groq ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  return AiOut.parse(JSON.parse(data.choices?.[0]?.message?.content ?? ""));
}

/** IST midnight today, for the daily cap. */
function istDayStart(): Date {
  const IST = 5.5 * 3600000;
  const t = new Date(Date.now() + IST);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - IST);
}

export async function assist(sql: postgres.Sql, studentId: string, me: string, fetchImpl: typeof fetch = fetch): Promise<AssistResult> {
  const [student] = await sql<Student[]>`
    select id, name, course, stage, language, interest, next_step, guardian_name, guardian_relation, consent_status, waiting_since from students where id = ${studentId}`;
  const rows = (await sql<Row[]>`
    select i.id, i.channel, i.direction, i.body_redacted, i.created_at, u.role as author_role, u.name as author_name
    from interactions i left join users u on u.id = i.author_user_id
    where i.student_id = ${studentId} order by i.created_at desc limit ${MAX_ROWS}`).reverse();
  const meFirst = firstName(me);
  if (!rows.length) return rulesAssist(student, rows, meFirst, "no_messages");
  const last = rows[rows.length - 1].id;

  const [cached] = await sql<{ result: AssistResult }[]>`select result from ai_cache where student_id = ${studentId} and last_interaction_id = ${last}`;
  if (cached) return { ...cached.result, source: "cache", reason: null };

  if (!env.groqKey()) return rulesAssist(student, rows, meFirst, "no_key");
  // Count attempts, not successes, so a failing key can't run past the cap.
  const capped = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext('groq_daily_cap'))`;
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from rate_events where key = 'groq' and at >= ${istDayStart()}`;
    if (n >= DAILY_CAP) return true;
    await tx`insert into rate_events (key) values ('groq')`;
    return false;
  });
  if (capped) return rulesAssist(student, rows, meFirst, "daily_cap");

  const { system, user } = buildPrompt(student, rows);
  let out: z.infer<typeof AiOut>;
  try {
    out = await callGroq(system, user, fetchImpl);
  } catch {
    return rulesAssist(student, rows, meFirst, "error");
  }
  if (containsContact(out.draft_reply) || containsContact(out.summary) || /https?:\/\//i.test(out.draft_reply)) {
    return rulesAssist(student, rows, meFirst, "unsafe_output");
  }
  const result: AssistResult = {
    summary: restore(out.summary, student),
    nextStep: restore(out.next_step, student),
    draft: student.consent_status === "given" ? restore(out.draft_reply, student) : "",
    source: "ai", reason: null,
  };
  await sql`insert into ai_cache (student_id, last_interaction_id, result) values (${studentId}, ${last}, ${sql.json(result as never)})
    on conflict (student_id) do update set last_interaction_id = excluded.last_interaction_id, result = excluded.result, created_at = now()`;
  return result;
}
