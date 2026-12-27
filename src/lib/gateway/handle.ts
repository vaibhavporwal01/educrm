import "server-only";
import { NextResponse } from "next/server";
import type postgres from "postgres";
import { DbWaking, ensureDb, isConnectError } from "../db";
import { lookupHash } from "../contacts";
import { ADAPTERS, GATEWAY_CHANNELS, type Channel, type InboundEvent } from "./adapters";
import { ingest } from "./ingest";

const H = { "Cache-Control": "no-store" };

/**
 * POST /api/gateway/[channel]: the only way a provider event enters. Signature on the raw body, then parse,
 * then the shared pipeline. Call state events (answered, declined, ended) update the simulated call instead.
 */
export async function handleGateway(channel: string, req: Request): Promise<Response> {
  if (!GATEWAY_CHANNELS.includes(channel as Channel)) return NextResponse.json({ error: "unknown_channel" }, { status: 404, headers: H });
  const adapter = ADAPTERS[channel as Channel];
  const raw = await req.text();
  if (raw.length > 64_000) return NextResponse.json({ error: "too_large" }, { status: 413, headers: H });
  if (!adapter.verify(raw, req.headers)) return NextResponse.json({ error: "bad_signature" }, { status: 401, headers: H });
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: "bad_payload" }, { status: 400, headers: H }); }
  const events = adapter.parse(payload);
  if (!events) return NextResponse.json({ error: "bad_payload" }, { status: 400, headers: H });

  let sql: postgres.Sql;
  try { sql = await ensureDb(); } catch (e) {
    if (e instanceof DbWaking || isConnectError(e)) return NextResponse.json({ error: "waking" }, { status: 503, headers: { ...H, "Retry-After": "5" } });
    throw e;
  }
  const results = [];
  for (const ev of events) {
    if ((ev.channel === "call" || ev.channel === "video") && ev.meta.call_id) results.push(await callEvent(sql, ev));
    else {
      const missed = (ev.channel === "call" || ev.channel === "video") && (ev.meta.event === "missed" || ev.meta.missed === true);
      const r = await ingest(sql, {
        channel: ev.channel, providerMsgId: ev.providerMsgId, from: ev.from, text: missed ? "" : ev.text,
        meta: missed ? { missed: true, duration_sec: 0 } : stripEvent(ev.meta), at: ev.at,
      });
      results.push({ duplicate: r.duplicate, created: r.created });
    }
  }
  // Providers only need to know it was accepted. No student data in the answer.
  return NextResponse.json({ ok: true, results }, { headers: H });
}

function stripEvent(meta: Record<string, unknown>) {
  const { event: _e, call_id: _c, ...rest } = meta;
  void _e; void _c;
  return rest;
}

async function callEvent(sql: postgres.Sql, ev: InboundEvent) {
  const [call] = await sql<{ id: string; student_id: string; state: string }[]>`select id, student_id, state from calls where id = ${String(ev.meta.call_id)}`;
  if (!call) return { ok: false, reason: "unknown_call" };
  // The event must come from the number that was called.
  const owns = ev.from.phone ? await sql`select 1 from contact_points where student_id = ${call.student_id} and value_hash = ${lookupHash("phone", ev.from.phone)}` : [];
  if (!owns.length) return { ok: false, reason: "wrong_caller" };
  if (ev.meta.event === "answered" && call.state === "ringing") await sql`update calls set state = 'active', answered_at = now() where id = ${call.id}`;
  else if ((ev.meta.event === "declined" || ev.meta.event === "ended") && call.state !== "ended") {
    await sql`update calls set state = 'ended', ended_at = now(), ended_by = 'student' where id = ${call.id}`;
  }
  return { ok: true };
}
