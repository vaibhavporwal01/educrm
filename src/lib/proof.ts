import "server-only";
import { NextResponse } from "next/server";
import type postgres from "postgres";
import { SIG_WINDOW_MS, signedText, verifySignature } from "./sig";
import { NO_STORE } from "./gate";

/** Checks that the caller holds the private key for publicJwk (used before a device is bound to the session). */
export async function checkKeyProof(sql: postgres.Sql, req: Request, raw: string, publicJwk: JsonWebKey): Promise<"ok" | "no_device_proof" | "stale_request" | "replayed" | "bad_signature"> {
  const ts = req.headers.get("x-ts"), nonce = req.headers.get("x-nonce"), sig = req.headers.get("x-sig");
  if (!ts || !nonce || !sig || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return "no_device_proof";
  if (Math.abs(Date.now() - Number(ts)) > SIG_WINDOW_MS) return "stale_request";
  const url = new URL(req.url);
  const ok = await verifySignature(publicJwk, await signedText(req.method, url.pathname + url.search, ts, nonce, raw), sig);
  if (!ok) return "bad_signature";
  const fresh = await sql`insert into request_nonces (nonce, expires_at) values (${nonce}, now() + interval '5 minutes') on conflict do nothing returning nonce`;
  return fresh.length ? "ok" : "replayed";
}

export function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function tooMany(sql: postgres.Sql, key: string, max: number, minutes: number): Promise<boolean> {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from rate_events where key = ${key} and at > now() - ${minutes + " minutes"}::interval`;
  return r.n >= max;
}

export async function hit(sql: postgres.Sql, key: string) {
  await sql`insert into rate_events (key) values (${key})`;
}
