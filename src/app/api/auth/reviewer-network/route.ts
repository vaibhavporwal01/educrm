import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { appendLog } from "@/lib/audit";
import { clientIp } from "@/lib/net";
import { loadSession } from "@/lib/session";
import { checkKeyProof, reply } from "@/lib/proof";
import { addReviewerNetwork, codeMatches, codeRateLimited, recordCodeTry } from "@/lib/reviewer";

export const runtime = "nodejs";
const Body = z.object({ code: z.string().max(100) });

/** Reviewer mode only: when a reviewer's IP changes, entering the code again adds the new network. */
export const POST = withDb(async (req: NextRequest) => {
  if (!env.reviewerMode()) return reply(404, { error: "not_found" });
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  const s = await loadSession(req);
  if (!s) return reply(401, { error: "not_signed_in", message: "Sign in first." });
  if (!s.device_id) return reply(401, { error: "no_device_proof", message: "Register this browser first." });
  const raw = await req.text();
  const parsed = Body.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })());
  if (!parsed.success) return reply(400, { error: "bad_request" });
  const [d] = await sql<{ public_key_jwk: JsonWebKey; status: string }[]>`select public_key_jwk, status from devices where id = ${s.device_id}`;
  if (!d || d.status !== "active") return reply(401, { error: "device_revoked", message: "Register this browser again." });
  const proof = await checkKeyProof(sql, req, raw, d.public_key_jwk);
  if (proof !== "ok") return reply(401, { error: proof });
  if (await codeRateLimited(sql, s.user_id, ip)) return reply(429, { error: "rate_limited", message: "Too many wrong codes. Wait 10 minutes." });
  if (!codeMatches(parsed.data.code)) {
    await recordCodeTry(sql, s.user_id, ip);
    return reply(403, { error: "wrong_code", message: "That office code isn't right." });
  }
  const network = await addReviewerNetwork(sql, ip, s.user_id);
  await sql`update sessions set simulated_outside = false where id_hash = ${s.id_hash}`;
  const entry = await appendLog({ actorId: s.user_id, actorRole: s.role, deviceId: s.device_id, ip, action: "add_reviewer_network", outcome: "allowed", detail: { network } }, sql);
  return reply(200, { network, entry });
});
