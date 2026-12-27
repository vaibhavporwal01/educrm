// The gateway pipeline against the local database: signatures, idempotency, matching, consent.
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import postgres from "postgres";
import { handleGateway } from "@/lib/gateway/handle";
import { signProviderPayload, type Channel } from "@/lib/gateway/adapters";
import { ingest } from "@/lib/gateway/ingest";
import { sendMessage, nextNineAm, inQuietHours } from "@/lib/gateway/send";
import { startCall } from "@/lib/calls";
import { lookupHash } from "@/lib/contacts";

const hasDb = !!process.env.DATABASE_URL && !!process.env.GATEWAY_APP_SECRET;

// A fresh never-valid demo number for each run, so reruns don't collide.
const demoPhone = () => "00000" + String(10000 + crypto.randomInt(89999));

function webhook(channel: Channel, payload: unknown, opts: { badSig?: boolean; raw?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json", ...signProviderPayload(channel, raw) };
  if (opts.badSig) for (const k of Object.keys(headers)) if (k !== "content-type") headers[k] = headers[k].replace(/[0-9a-f]$/, (c) => (c === "0" ? "1" : "0"));
  return handleGateway(channel, new Request(`http://localhost/api/gateway/${channel}`, { method: "POST", headers, body: raw }));
}

function wa(phone: string, id: string, text: string, name = "Test Student") {
  return { object: "whatsapp_business_account", entry: [{ changes: [{ value: {
    contacts: [{ profile: { name }, wa_id: "91" + phone }],
    messages: [{ from: "91" + phone, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
  } }] }] };
}

describe.skipIf(!hasDb)("gateway", () => {
  let sql: postgres.Sql;
  beforeAll(() => { sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 2 }); });
  afterAll(async () => { await sql.end(); });

  const studentsFor = async (phone: string) =>
    sql<{ id: string }[]>`select distinct student_id as id from contact_points where value_hash = ${lookupHash("phone", phone)}`;

  it("refuses a webhook with a bad signature and saves nothing", async () => {
    const phone = demoPhone();
    const id = "wamid.BAD" + crypto.randomUUID();
    const res = await webhook("whatsapp", wa(phone, id, "hello"), { badSig: true });
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe("bad_signature");
    expect(await sql`select 1 from interactions where provider_msg_id = ${id}`).toHaveLength(0);
    // Signed for a different body: also refused.
    const signed = signProviderPayload("sms", JSON.stringify({ id: "x", from: { phone }, text: "a" }));
    const res2 = await handleGateway("sms", new Request("http://localhost/api/gateway/sms", { method: "POST", headers: signed, body: JSON.stringify({ id: "x", from: { phone }, text: "b" }) }));
    expect(res2.status).toBe(401);
    // No signature at all.
    const res3 = await handleGateway("email", new Request("http://localhost/api/gateway/email", { method: "POST", body: "{}" }));
    expect(res3.status).toBe(401);
  });

  it("saves a duplicate delivery once", async () => {
    const phone = demoPhone();
    const id = "wamid.DUP" + crypto.randomUUID();
    const body = wa(phone, id, "Is hostel available for first years?");
    const a = await webhook("whatsapp", body);
    const b = await webhook("whatsapp", body);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await b.json()).results[0].duplicate).toBe(true);
    expect(await sql`select 1 from interactions where provider_msg_id = ${id}`).toHaveLength(1);
    expect(await studentsFor(phone)).toHaveLength(1);
  });

  it("seals a number in an inbound message and stores it as a contact", async () => {
    const phone = demoPhone();
    const id = "wamid.SEAL" + crypto.randomUUID();
    expect((await webhook("whatsapp", wa(phone, id, "call my father on 00000 12345 after 6"))).status).toBe(200);
    const [row] = await sql<{ body_redacted: string; student_id: string }[]>`select body_redacted, student_id from interactions where provider_msg_id = ${id}`;
    expect(row.body_redacted).not.toMatch(/00000 ?12345|12345/);
    expect(row.body_redacted).toContain("[[sealed:phone]]");
    const c = await sql`select 1 from contact_points where student_id = ${row.student_id} and value_hash = ${lookupHash("phone", "0000012345")}`;
    expect(c).toHaveLength(1);
  });

  it("makes one student from WhatsApp and email when a form shares the contact", async () => {
    const phone = demoPhone();
    const email = `gw.${crypto.randomUUID().slice(0, 8)}@example.com`;
    await webhook("whatsapp", wa(phone, "wamid.ONE" + crypto.randomUUID(), "Hi, BBA fees?", "Ritika Paul"));
    // The form carries both: the phone links it to the WhatsApp student, and the email is added to that record.
    await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone, email, name: "Ritika Paul" }, text: "Please call me", profile: { course: "BBA", consent: true } });
    const res = await webhook("email", { id: "mail-" + crypto.randomUUID(), from: { email, name: "Ritika Paul" }, text: "Sending my marksheet", meta: { subject: "Marksheet" } });
    expect(res.status).toBe(200);
    const byPhone = await studentsFor(phone);
    const byEmail = await sql<{ id: string }[]>`select distinct student_id as id from contact_points where value_hash = ${lookupHash("email", email)}`;
    expect(byPhone).toHaveLength(1);
    expect(byEmail.map((r) => r.id)).toEqual([byPhone[0].id]);
    const chans = await sql<{ channel: string }[]>`select channel from interactions where student_id = ${byPhone[0].id} order by created_at`;
    expect(chans.map((c) => c.channel)).toEqual(["whatsapp", "form", "email"]);
  });

  it("blocks every channel once consent is withdrawn", async () => {
    const phone = demoPhone();
    const r = await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone, name: "Consent Test" }, text: "Hello", profile: { course: "BCA", consent: true } });
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`;
    const ok = await sendMessage(sql, { studentId: r.studentId, userId: u.id, channel: "webchat", text: "Hi, this is Priya from Northfield.", reviewerMode: true });
    expect(ok.ok).toBe(true);
    await sql`update students set consent_status = 'withdrawn' where id = ${r.studentId}`;
    for (const channel of ["whatsapp", "sms", "email", "webchat"] as const) {
      const res = await sendMessage(sql, { studentId: r.studentId, userId: u.id, channel, text: "Following up", reviewerMode: true });
      expect(res.ok, channel).toBe(false);
      if (!res.ok) expect(res.refusal.code).toBe("no_consent");
    }
  });

  it("refuses a message to a student that contains a phone number", async () => {
    const phone = demoPhone();
    const r = await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone, name: "Block Test" }, text: "Hello", profile: { course: "BCA", consent: true } });
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`;
    const res = await sendMessage(sql, { studentId: r.studentId, userId: u.id, channel: "webchat", text: "WhatsApp me on 98111 22334", reviewerMode: true });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.refusal.code).toBe("contact_in_message");
  });
  it("in quiet hours, reviewer mode only adds a note; otherwise messages are held and calls refused", async () => {
    const phone = demoPhone();
    const r = await ingest(sql, { channel: "form", providerMsgId: "form-" + crypto.randomUUID(), from: { phone, name: "Night Test" }, text: "Hello", profile: { course: "BCA", consent: true } });
    // No message from the student in the last 15 minutes, so the quiet-hours rule applies.
    await sql`update interactions set created_at = now() - interval '3 hours' where student_id = ${r.studentId}`;
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`;
    // 2:00 AM IST, at least 17 hours from now, whatever time the test runs.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(nextNineAm().getTime() + 17 * 3600000));
    try {
      expect(inQuietHours()).toBe(true);
      const rev = await sendMessage(sql, { studentId: r.studentId, userId: u.id, channel: "webchat", text: "Reply at night", reviewerMode: true });
      expect(rev.ok).toBe(true);
      if (rev.ok) { expect(rev.heldUntil).toBeNull(); expect(rev.note).toMatch(/reviewer mode/); }
      const held = await sendMessage(sql, { studentId: r.studentId, userId: u.id, channel: "webchat", text: "Reply at night", reviewerMode: false });
      expect(held.ok).toBe(true);
      if (held.ok) expect(held.heldUntil).not.toBeNull();
      const callRev = await startCall(sql, { studentId: r.studentId, userId: u.id, kind: "call", reviewerMode: true });
      expect(callRev.ok).toBe(true);
      if (callRev.ok) expect(callRev.note).toMatch(/reviewer mode/);
      await sql`update calls set state = 'ended', outcome = 'No answer' where student_id = ${r.studentId}`;
      const callNo = await startCall(sql, { studentId: r.studentId, userId: u.id, kind: "call", reviewerMode: false });
      expect(callNo.ok).toBe(false);
      if (!callNo.ok) expect(callNo.code).toBe("quiet_hours");
    } finally { vi.useRealTimers(); }
  });
});
