import "server-only";
import crypto from "node:crypto";
import { z } from "zod";
import { env } from "../env";

export type Channel = "whatsapp" | "sms" | "email" | "call" | "video";
export const GATEWAY_CHANNELS: Channel[] = ["whatsapp", "sms", "email", "call", "video"];

export type InboundEvent = {
  channel: Channel;
  providerMsgId: string;
  from: { phone?: string; email?: string; name?: string };
  text?: string;
  meta: Record<string, unknown>;
  at: Date;
};

export type Adapter = {
  /** Checks the provider signature over the exact raw body. */
  verify(rawBody: string, headers: Headers): boolean;
  /** Turns the provider payload into events. Returns null if the payload isn't valid. */
  parse(payload: unknown): InboundEvent[] | null;
  /** Hands a message to the provider. Every provider here is simulated, so nothing leaves the server. */
  send(contact: string, message: string): Promise<{ providerMsgId: string; simulated: true }>;
};

export function hmacHex(secret: string, raw: string): string {
  return crypto.createHmac("sha256", secret).update(raw, "utf8").digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Header value "sha256=<hex>" over the raw body. */
function verifyHeader(header: string, raw: string, headers: Headers): boolean {
  const got = headers.get(header) ?? "";
  const m = got.match(/^sha256=([0-9a-f]{64})$/i);
  if (!m) return false;
  return safeEqual(m[1].toLowerCase(), hmacHex(env.gatewaySecret(), raw));
}

async function simulatedSend(): Promise<{ providerMsgId: string; simulated: true }> {
  return { providerMsgId: "sim-" + crypto.randomUUID(), simulated: true };
}

// WhatsApp: Meta Cloud API webhook shape, signed with X-Hub-Signature-256. Going live needs Meta credentials and the real send call.
const WaPayload = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    changes: z.array(z.object({
      value: z.object({
        contacts: z.array(z.object({ profile: z.object({ name: z.string().max(100) }).optional(), wa_id: z.string().max(20) })).optional(),
        messages: z.array(z.object({
          from: z.string().max(20),
          id: z.string().min(1).max(200),
          timestamp: z.string().max(20),
          type: z.string(),
          text: z.object({ body: z.string().max(4000) }).optional(),
        })).optional(),
      }),
    })),
  })).min(1),
});

const whatsapp: Adapter = {
  verify: (raw, headers) => verifyHeader("x-hub-signature-256", raw, headers),
  parse(payload) {
    const p = WaPayload.safeParse(payload);
    if (!p.success) return null;
    const out: InboundEvent[] = [];
    for (const e of p.data.entry) for (const c of e.changes) {
      const names = new Map((c.value.contacts ?? []).map((k) => [k.wa_id, k.profile?.name]));
      for (const m of c.value.messages ?? []) {
        if (m.type !== "text" || !m.text) continue;
        out.push({ channel: "whatsapp", providerMsgId: m.id, from: { phone: m.from, name: names.get(m.from) }, text: m.text.body, meta: {}, at: new Date(Number(m.timestamp) * 1000 || Date.now()) });
      }
    }
    return out;
  },
  send: simulatedSend,
};

// SMS, email, call and video: one simple payload, signed with X-EduCRM-Signature.
const Simple = z.object({
  id: z.string().min(1).max(200),
  from: z.object({ phone: z.string().max(20).optional(), email: z.string().email().max(200).optional(), name: z.string().max(100).optional() }),
  text: z.string().max(4000).optional(),
  at: z.string().datetime().optional(),
  meta: z.object({
    subject: z.string().max(200).optional(),
    missed: z.boolean().optional(),
    duration_sec: z.number().int().min(0).max(86400).optional(),
    call_id: z.string().uuid().optional(),
    event: z.enum(["missed", "answered", "declined", "ended"]).optional(),
  }).optional(),
});

function simple(channel: Channel): Adapter {
  return {
    verify: (raw, headers) => verifyHeader("x-educrm-signature", raw, headers),
    parse(payload) {
      const p = Simple.safeParse(payload);
      if (!p.success) return null;
      if (!p.data.from.phone && !p.data.from.email) return null;
      if ((channel === "sms" || channel === "call" || channel === "video") && !p.data.from.phone) return null;
      if (channel === "email" && !p.data.from.email) return null;
      return [{ channel, providerMsgId: p.data.id, from: p.data.from, text: p.data.text, meta: { ...(p.data.meta ?? {}) }, at: p.data.at ? new Date(p.data.at) : new Date() }];
    },
    send: simulatedSend,
  };
}

export const ADAPTERS: Record<Channel, Adapter> = {
  whatsapp,
  sms: simple("sms"),
  email: simple("email"),
  call: simple("call"),
  video: simple("video"),
};

/** Signs a payload the way the simulated providers do. Used by the student phone simulator and tests. */
export function signProviderPayload(channel: Channel, raw: string): Record<string, string> {
  const sig = "sha256=" + hmacHex(env.gatewaySecret(), raw);
  return channel === "whatsapp" ? { "x-hub-signature-256": sig } : { "x-educrm-signature": sig };
}
