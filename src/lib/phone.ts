import "server-only";
import crypto from "node:crypto";
import type postgres from "postgres";
import { lookupHash } from "./contacts";
import { PERSONAS } from "./personas";
import { readToken } from "./tokens";
import { signProviderPayload, type Channel } from "./gateway/adapters";
import { handleGateway } from "./gateway/handle";

export type PhoneIdentity = { phone: string; email: string | null; name: string; studentId: string | null };

/** Who the simulated phone belongs to: a demo persona, or a new student holding a phone token. */
export async function phoneIdentity(sql: postgres.Sql, persona: string | null, token: string | null, newPhone: string | null, newName: string | null): Promise<PhoneIdentity | null> {
  const p = PERSONAS.find((x) => x.key === persona);
  if (p) {
    const [s] = await sql<{ id: string }[]>`select s.id from students s join contact_points c on c.student_id = s.id where c.value_hash = ${lookupHash("phone", p.phone)} and s.is_demo_persona order by s.last_contact_at desc nulls last limit 1`;
    return { phone: p.phone, email: p.email, name: p.name, studentId: s?.id ?? null };
  }
  const sid = readToken("phone", token);
  if (sid) {
    const [s] = await sql<{ name: string; phone: string }[]>`select s.name, ${newPhone ?? ""}::text as phone from students s where s.id = ${sid}`;
    if (!s || !newPhone) return null;
    // The token must belong to this phone number.
    const owns = await sql`select 1 from contact_points where student_id = ${sid} and value_hash = ${lookupHash("phone", newPhone)}`;
    if (!owns.length) return null;
    return { phone: newPhone, email: `student.${newPhone.slice(-5)}@example.com`, name: s.name, studentId: sid };
  }
  // First message from a new student: only numbers in the never-valid demo range.
  if (newPhone && /^00000\d{5}$/.test(newPhone)) return { phone: newPhone, email: `student.${newPhone.slice(-5)}@example.com`, name: (newName ?? "").trim().slice(0, 60) || "New student", studentId: null };
  return null;
}

/** Plays the provider: builds the channel's webhook payload, signs it, and hands it to the gateway handler. */
export async function deliverAsProvider(channel: Channel, body: { text?: string; meta?: Record<string, unknown> }, who: PhoneIdentity): Promise<Response> {
  const id = (channel === "whatsapp" ? "wamid.SIM" : "sim-") + crypto.randomUUID().replace(/-/g, "");
  const phone91 = "91" + who.phone;
  const payload = channel === "whatsapp"
    ? { object: "whatsapp_business_account", entry: [{ changes: [{ value: { contacts: [{ profile: { name: who.name }, wa_id: phone91 }], messages: [{ from: phone91, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: body.text ?? "" } }] } }] }] }
    : { id, from: channel === "email" ? { email: who.email ?? undefined, name: who.name } : { phone: phone91, name: who.name }, text: body.text, at: new Date().toISOString(), meta: body.meta };
  const raw = JSON.stringify(payload);
  const req = new Request(`http://gateway.internal/api/gateway/${channel}`, { method: "POST", headers: { "content-type": "application/json", ...signProviderPayload(channel, raw) }, body: raw });
  return handleGateway(channel, req);
}
