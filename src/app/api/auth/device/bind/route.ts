import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { appendLog } from "@/lib/audit";
import { clientIp } from "@/lib/net";
import { loadSession } from "@/lib/session";
import { checkKeyProof, reply } from "@/lib/proof";
import { UUID_RE } from "@/lib/scope";

export const runtime = "nodejs";
const Body = z.object({ deviceId: z.string().regex(UUID_RE) });

/** Links this session to a browser that registered earlier, after checking it still holds the key. */
export const POST = withDb(async (req: NextRequest) => {
  const sql = db();
  const ip = clientIp(req.headers, env.onVercel());
  const s = await loadSession(req);
  if (!s) return reply(401, { error: "not_signed_in", message: "Sign in first." });
  const raw = await req.text();
  const parsed = Body.safeParse((() => { try { return JSON.parse(raw); } catch { return null; } })());
  if (!parsed.success) return reply(400, { error: "bad_request" });
  const [d] = await sql<{ id: string; label: string; status: string; public_key_jwk: JsonWebKey }[]>`
    select id, label, status, public_key_jwk from devices where id = ${parsed.data.deviceId}`;
  if (!d) return reply(404, { error: "unknown_device", message: "This browser is not registered. Register it again." });
  const proof = await checkKeyProof(sql, req, raw, d.public_key_jwk);
  if (proof !== "ok") {
    const entry = await appendLog({ actorId: s.user_id, actorRole: s.role, deviceId: d.id, ip, action: "bind_device", outcome: "denied", detail: { code: proof } }, sql);
    return reply(401, { error: proof, message: "This browser's key did not match.", entry });
  }
  if (d.status === "revoked") return reply(401, { error: "device_revoked", message: "A manager revoked this browser. Register it again." });
  await sql`update sessions set device_id = ${d.id} where id_hash = ${s.id_hash}`;
  return reply(200, { device: { id: d.id, label: d.label, status: d.status }, serverTime: Date.now() });
});
