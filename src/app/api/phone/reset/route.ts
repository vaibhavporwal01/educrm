import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { clientIp } from "@/lib/net";
import { hit, tooMany } from "@/lib/proof";
import { appendLog } from "@/lib/audit";
import { resetPersona } from "@/lib/demo";

export const runtime = "nodejs";
const Body = z.object({ persona: z.string().max(20) });

/** Reviewer mode only: put a demo persona back to its seeded state. Register entries are never removed. */
export const POST = withDb(async (req: NextRequest) => {
  const H = { "Cache-Control": "no-store" };
  if (!env.reviewerMode()) return NextResponse.json({ error: "not_found" }, { status: 404, headers: H });
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  if (await tooMany(sql, `reset:${ip}`, 10, 10)) return NextResponse.json({ error: "rate_limited", message: "Too many resets. Wait a few minutes." }, { status: 429, headers: H });
  const p = Body.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: "bad_request" }, { status: 400, headers: H });
  await hit(sql, `reset:${ip}`);
  const r = await resetPersona(sql, p.data.persona);
  if (!r.ok) return NextResponse.json({ error: r.reason, message: "This student can't be reset." }, { status: 404, headers: H });
  await appendLog({ actorId: null, actorRole: "reviewer", deviceId: null, ip, action: "demo_reset", studentId: r.studentId, outcome: "allowed", detail: { persona: p.data.persona } }, sql);
  return NextResponse.json({ ok: true }, { headers: H });
});
