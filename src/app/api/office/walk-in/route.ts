import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { lookupHash } from "@/lib/contacts";
import { ingest } from "@/lib/gateway/ingest";

export const runtime = "nodejs";
const Body = z.object({
  name: z.string().trim().min(2).max(80),
  mobile: z.string().trim().min(8).max(20),
  language: z.enum(["English", "Hindi", "Marathi", "Bengali", "Malayalam"]),
  course: z.string().trim().min(2).max(60),
  asked: z.string().trim().max(500).optional().default(""),
  cameWith: z.string().max(30).optional(),
  consent: z.boolean(),
  under18: z.boolean().default(false),
  parentAgreed: z.boolean().default(false),
  guardianName: z.string().trim().max(80).optional(),
  decision: z.enum(["new", "existing"]).optional(),
});

/** Front desk walk-in. Same pipeline as every channel. The number is sealed as soon as it's saved. */
export const POST = withOffice(async (ctx) => {
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "save_walk_in", detail: { reason: "Fill name, mobile, language and course." } });
  const f = p.data;
  if (!/^\+?[\d\s-]{10,16}$/.test(f.mobile) || f.mobile.replace(/\D/g, "").length < 10) {
    return { status: 422, body: { error: "bad_mobile", message: "Enter a 10 digit mobile number." }, log: null };
  }
  if (!f.consent) return { status: 422, body: { error: "no_consent", message: "Read out the privacy notice and tick the box before saving." }, log: null };
  if (f.under18 && !f.parentAgreed) return { status: 422, body: { error: "need_parent", message: "A student under 18 needs a parent present who agrees." }, log: null };
  // Say only that the number exists. Never whose it is.
  if (!f.decision) {
    const known = await ctx.sql`select 1 from contact_points where value_hash = ${lookupHash("phone", f.mobile)} limit 1`;
    if (known.length) return { status: 409, body: { error: "number_exists", message: "This mobile is already with us. If it is a shared family phone, save as a new student." }, log: null };
  }
  const r = await ingest(ctx.sql, {
    channel: "walkin", providerMsgId: null, from: { phone: f.mobile, name: f.name },
    text: f.asked || "Walked in to ask about admission.", authorUserId: ctx.user.id, forceNew: f.decision === "new",
    meta: { where: "front desk", ...(f.cameWith ? { with: f.cameWith.toLowerCase() } : {}) },
    profile: { course: f.course, language: f.language, consent: true, under18: f.under18, guardianName: f.under18 ? f.guardianName : undefined, guardianRelation: f.under18 ? (f.cameWith ?? "Parent") : undefined, source: "Walk-in" },
  });
  const [s] = await ctx.sql<{ name: string; owner: string | null; reason: string | null }[]>`
    select s.name, u.name as owner, s.assigned_reason as reason from students s left join users u on u.id = s.owner_id where s.id = ${r.studentId}`;
  return {
    body: { ok: true, created: r.created, assignedTo: r.created ? s.owner : null, reason: r.created ? s.reason : null },
    log: { action: "save_walk_in", studentId: r.studentId, detail: { created: r.created } },
  };
}, { roles: ["counsellor", "lead", "manager"] });
