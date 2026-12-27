import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { appendLog } from "@/lib/audit";
import { clientIp } from "@/lib/net";
import { loadSession } from "@/lib/session";
import { cleanPublicJwk } from "@/lib/sig";
import { checkKeyProof, reply } from "@/lib/proof";
import { addReviewerNetwork, codeMatches, codeRateLimited, recordCodeTry } from "@/lib/reviewer";

export const runtime = "nodejs";
const Body = z.object({ label: z.string().trim().min(1).max(40), code: z.string().max(100).optional().default(""), publicKeyJwk: z.unknown() });

/** Registers this browser's public key. The request is signed with the new private key to prove the browser holds it. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  const s = await loadSession(req);
  if (!s) return reply(401, { error: "not_signed_in", message: "Sign in first." });
  const raw = await req.text();
  const parsed = Body.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })());
  if (!parsed.success) return reply(400, { error: "bad_request", message: "Name this device and try again." });
  const jwk = cleanPublicJwk(parsed.data.publicKeyJwk);
  if (!jwk) return reply(400, { error: "bad_request", message: "This browser's key was not valid." });
  const proof = await checkKeyProof(sql, req, raw, jwk);
  if (proof !== "ok") return reply(401, { error: proof, message: "The browser key could not be checked. Reload and try again." });

  const reviewer = env.reviewerMode();
  if (reviewer) {
    if (await codeRateLimited(sql, s.user_id, ip)) return reply(429, { error: "rate_limited", message: "Too many wrong codes. Wait 10 minutes." });
    if (!codeMatches(parsed.data.code)) {
      await recordCodeTry(sql, s.user_id, ip);
      const entry = await appendLog({ actorId: s.user_id, actorRole: s.role, deviceId: null, ip, action: "register_device", outcome: "denied", detail: { code: "wrong_code" } }, sql);
      return reply(403, { error: "wrong_code", message: "That office code isn't right. Check it and try again.", entry });
    }
  }
  const [d] = await sql<{ id: string; status: string }[]>`
    insert into devices (label, public_key_jwk, status, registered_by) values (${parsed.data.label}, ${sql.json(jwk as never)}, ${reviewer ? "active" : "pending"}, ${s.user_id})
    returning id, status`;
  await sql`update sessions set device_id = ${d.id}, simulated_outside = false where id_hash = ${s.id_hash}`;
  const network = reviewer ? await addReviewerNetwork(sql, ip, s.user_id) : null;
  const entry = await appendLog({ actorId: s.user_id, actorRole: s.role, deviceId: d.id, ip, action: "register_device", outcome: "allowed", detail: { label: parsed.data.label, network, status: d.status } }, sql);
  return reply(200, { device: { id: d.id, label: parsed.data.label, status: d.status }, network, entry, serverTime: Date.now() });
});
