import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { ingest } from "@/lib/gateway/ingest";

export const runtime = "nodejs";
const phone = z.string().trim().max(20).refine((v) => { const d = v.replace(/\D/g, ""); return d.length >= 10 && d.length <= 13 && /^\+?[\d\s()-]+$/.test(v); }, "Enter a 10 digit mobile number.");
const Body = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(80),
  mobile: phone,
  email: z.string().trim().email("Check the email address.").max(200).optional().or(z.literal("")),
  course: z.enum(["MBA Finance", "MBA Marketing", "MBA HR", "BBA", "B.Tech CSE", "B.Tech ECE", "BCA", "MCA"]),
  language: z.enum(["English", "Hindi"]),
  preferredChannel: z.enum(["whatsapp", "call", "sms", "email"]),
  bestTime: z.enum(["Morning", "Afternoon", "After 5 PM", "Any time"]),
  question: z.string().trim().max(500).optional().default(""),
  consent: z.literal(true, { message: "Tick the box so we may contact you about admission." }),
  under18: z.boolean().default(false),
  parentName: z.string().trim().max(80).optional(),
  parentMobile: phone.optional().or(z.literal("")),
  parentAgrees: z.boolean().default(false),
});

/** Public enquiry form on the Northfield page. Real input, same pipeline as every channel. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const H = { "Cache-Control": "no-store" };
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `enquire:${ip}`, 10, 10)) return NextResponse.json({ error: "rate_limited", message: "Too many enquiries from this network. Try again in 10 minutes." }, { status: 429, headers: H });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request", message: p.error.issues[0]?.message ?? "Check the form and try again." }, { status: 400, headers: H });
  const f = p.data;
  if (f.under18 && (!f.parentName || !f.parentMobile || !f.parentAgrees)) {
    return NextResponse.json({ error: "need_parent", message: "Students under 18 need a parent's name, mobile and agreement." }, { status: 400, headers: H });
  }
  await hit(sql, `enquire:${ip}`);
  await ingest(sql, {
    channel: "form", providerMsgId: "form-" + crypto.randomUUID(),
    from: { phone: f.mobile, email: f.email || undefined, name: f.name },
    text: f.question || `Please call me about ${f.course}.`,
    profile: { course: f.course, language: f.language, preferredChannel: f.preferredChannel, bestTime: f.bestTime, consent: true, under18: f.under18,
      guardianName: f.under18 ? f.parentName : undefined, guardianRelation: f.under18 ? "Parent" : undefined, guardianPhone: f.under18 ? f.parentMobile || undefined : undefined, source: "Enquiry form" },
  });
  // Nothing about the record comes back, so the form can't be used to look people up.
  return NextResponse.json({ ok: true }, { headers: H });
});
