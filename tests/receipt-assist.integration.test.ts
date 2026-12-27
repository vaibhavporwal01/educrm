// Access receipt and the AI helper, against the local database. Groq is mocked: no network, no quota used.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import postgres from "postgres";
import { NextRequest } from "next/server";
import { ingest } from "@/lib/gateway/ingest";
import { sendMessage } from "@/lib/gateway/send";
import { startCall } from "@/lib/calls";
import { createReceiptToken } from "@/lib/receipt";
import { assist, DAILY_CAP, redactForAi } from "@/lib/assist";

const hasDb = !!process.env.DATABASE_URL && !!process.env.SESSION_SECRET;
const demoPhone = () => "00000" + String(10000 + crypto.randomInt(89999));

describe.skipIf(!hasDb)("access receipt", () => {
  let sql: postgres.Sql;
  let priyaId: string;
  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 2 });
    priyaId = (await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`)[0].id;
  });
  afterAll(async () => { await sql.end(); });

  async function getReceipt(token: string) {
    const { GET } = await import("@/app/api/receipt/[token]/route");
    const res = await GET(new NextRequest(`http://localhost/api/receipt/${token}`, { headers: { "x-forwarded-for": "127.0.0.1" } }), { params: Promise.resolve({ token }) });
    return { status: res.status, text: await res.clone().text(), json: await res.json() };
  }
  async function stop(token: string) {
    const { POST } = await import("@/app/api/receipt/[token]/stop/route");
    const res = await POST(new NextRequest(`http://localhost/api/receipt/${token}/stop`, { method: "POST", headers: { "x-forwarded-for": "127.0.0.1" } }), { params: Promise.resolve({ token }) });
    return { status: res.status, json: await res.json() };
  }

  it("shows who opened the record, with first names and roles only", async () => {
    const [aarav] = await sql<{ id: string }[]>`select id from students where name = 'Aarav Sethi'`;
    const token = await createReceiptToken(sql, aarav.id);
    const r = await getReceipt(token);
    expect(r.status).toBe(200);
    expect(r.json.firstName).toBe("Aarav");
    expect(r.json.rows.length).toBeGreaterThan(0);
    for (const row of r.json.rows) {
      expect(row.who).not.toContain(" ");
      expect(["counsellor", "team lead", "manager"]).toContain(row.role);
    }
    // No ids, no emails, no numbers.
    expect(r.text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(r.text).not.toMatch(/@/);
    expect(r.text.replace(/"\d{4}-\d{2}-\d{2}T[^"]+"/g, "")).not.toMatch(/\d{7,}/);
  });

  it("refuses a wrong or expired token with the same 404", async () => {
    expect((await getReceipt("x".repeat(32))).status).toBe(404);
    expect((await getReceipt("short")).status).toBe(404);
    const r = await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone: demoPhone(), name: "Expiry Test" }, text: "Hi", profile: { course: "BBA", consent: true } });
    const token = await createReceiptToken(sql, r.studentId);
    expect((await getReceipt(token)).status).toBe(200);
    await sql`update receipt_tokens set expires_at = now() - interval '1 minute' where student_id = ${r.studentId}`;
    expect((await getReceipt(token)).status).toBe(404);
  });

  it("Stop all contact blocks every send and call on the server and cancels held messages", async () => {
    const r = await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone: demoPhone(), name: "Receipt Test" }, text: "Hello", profile: { course: "BCA", consent: true } });
    const held = await sendMessage(sql, { studentId: r.studentId, userId: priyaId, channel: "webchat", text: "Morning reply", reviewerMode: false });
    expect(held.ok).toBe(true);
    // Make it look held for quiet hours.
    await sql`update interactions set meta = meta || ${sql.json({ held_until: new Date(Date.now() + 3600000).toISOString() } as never)} where id = ${held.ok ? held.interactionId : ""}`;
    const token = await createReceiptToken(sql, r.studentId);
    const s1 = await stop(token);
    expect(s1.status).toBe(200);
    expect(s1.json.already).toBe(false);
    expect((await stop(token)).json.already).toBe(true);
    const [st] = await sql<{ consent_status: string }[]>`select consent_status from students where id = ${r.studentId}`;
    expect(st.consent_status).toBe("withdrawn");
    for (const channel of ["whatsapp", "sms", "email", "webchat"] as const) {
      const res = await sendMessage(sql, { studentId: r.studentId, userId: priyaId, channel, text: "Still there?", reviewerMode: true });
      expect(res.ok, channel).toBe(false);
    }
    const call = await startCall(sql, { studentId: r.studentId, userId: priyaId, kind: "call", reviewerMode: true });
    expect(call.ok).toBe(false);
    const [h] = await sql<{ cancelled: boolean }[]>`select (meta->>'cancelled')::boolean as cancelled from interactions where id = ${held.ok ? held.interactionId : ""}`;
    expect(h.cancelled).toBe(true);
    const view = await getReceipt(token);
    expect(view.json.consent.status).toBe("withdrawn");
    const log = await sql`select 1 from access_log where student_id = ${r.studentId} and action = 'stop_all_contact'`;
    expect(log.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!hasDb)("AI helper", () => {
  let sql: postgres.Sql;
  const savedKey = process.env.GROQ_API_KEY;
  beforeAll(() => { sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 2 }); });
  afterAll(async () => { process.env.GROQ_API_KEY = savedKey; await sql.end(); });

  async function student(text: string) {
    const r = await ingest(sql, { channel: "whatsapp", providerMsgId: "wamid.AI" + crypto.randomUUID(), from: { phone: demoPhone(), name: "Kiran Bedi" }, text });
    return r.studentId;
  }

  it("redacts names, numbers and emails", () => {
    const t = redactForAi("Kiran here, papa Mahesh Bedi ka number 98765 43210, mail kiran.b@gmail.com [[sealed:phone]]", { name: "Kiran Bedi", guardian_name: "Mahesh Bedi" });
    expect(t).not.toMatch(/Kiran|Mahesh|Bedi|98765|gmail/);
    expect(t).toContain("[student]");
    expect(t).toContain("[parent]");
    expect(t).toContain("[number sealed]");
  });

  it("sends only redacted text to Groq, caches the answer, and puts the name back in the draft", async () => {
    process.env.GROQ_API_KEY = "test-key";
    const id = await student("Hi, Kiran Bedi here. Hostel fees kitni hai? Call 98111 22334");
    const sent: string[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: "[student] asked about hostel fees.", next_step: "Share the hostel fee.", draft_reply: "Hi [student], hostel details aaj bhej deti hoon." }) } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const a = await assist(sql, id, "Priya Nair", fake);
    expect(a.source).toBe("ai");
    expect(a.draft).toBe("Hi Kiran, hostel details aaj bhej deti hoon.");
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]);
    expect(body.model).toBe("openai/gpt-oss-120b");
    const prompt = body.messages.map((m: { content: string }) => m.content).join("\n");
    expect(prompt).not.toMatch(/Kiran|Bedi|98111|22334|Priya/);
    expect(prompt).toContain("[student]");
    expect(prompt).toMatch(/Hinglish/);
    const again = await assist(sql, id, "Priya Nair", fake);
    expect(again.source).toBe("cache");
    expect(sent).toHaveLength(1);
  });

  it("falls back to rules with no key, on error, on unsafe output and over the daily cap", async () => {
    const id = await student("Is the MBA hostel available?");
    process.env.GROQ_API_KEY = "";
    expect((await assist(sql, id, "Priya Nair")).reason).toBe("no_key");
    process.env.GROQ_API_KEY = "test-key";
    const failing = (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    const e = await assist(sql, id, "Priya Nair", failing);
    expect(e.source).toBe("rules");
    expect(e.reason).toBe("error");
    expect(e.draft).toContain("Kiran");
    const leaky = (async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: "ok", next_step: "ok", draft_reply: "Call me on 98111 22334" }) } }] }))) as unknown as typeof fetch;
    expect((await assist(sql, id, "Priya Nair", leaky)).reason).toBe("unsafe_output");
    // Fill today's cap, then nothing goes to Groq.
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from rate_events where key = 'groq' and at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'`;
    const fill = Math.max(0, DAILY_CAP - n + 1);
    await sql`insert into rate_events (key) select 'groq' from generate_series(1, ${fill})`;
    let called = false;
    const spy = (async () => { called = true; return new Response("{}"); }) as unknown as typeof fetch;
    try {
      expect((await assist(sql, id, "Priya Nair", spy)).reason).toBe("daily_cap");
      expect(called).toBe(false);
    } finally {
      await sql`delete from rate_events where id in (select id from rate_events where key = 'groq' order by id desc limit ${fill})`;
    }
  });
});
