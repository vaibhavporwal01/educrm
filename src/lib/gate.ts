import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import type postgres from "postgres";
import { DbWaking, ensureDb, isConnectError } from "./db";
import { env } from "./env";
import { appendLog } from "./audit";
import { clientIp, ipInCidr } from "./net";
import { loadSession, type Role, type SessionRow } from "./session";
import { SIG_WINDOW_MS, signedText, verifySignature } from "./sig";

export type DenyCode =
  | "not_signed_in"
  | "session_locked"
  | "no_device_proof"
  | "device_revoked"
  | "device_pending"
  | "stale_request"
  | "replayed"
  | "bad_signature"
  | "outside_office"
  | "not_allowed"
  | "not_found"
  | "bad_request";

const MESSAGES: Record<DenyCode, string> = {
  not_signed_in: "You are not signed in. Sign in again.",
  session_locked: "This session is locked. Sign in again or ask your team lead.",
  no_device_proof: "This request did not come from a registered browser.",
  device_revoked: "This browser's registration was revoked by a manager.",
  device_pending: "This browser is waiting for a manager to approve it.",
  stale_request: "The request time is too far from the server time. Reload the page.",
  replayed: "This request was already used once.",
  bad_signature: "The request signature does not match.",
  outside_office: "Student data only opens on an office network.",
  not_allowed: "Your role can't do this.",
  not_found: "Not found.",
  bad_request: "The request was not valid.",
};

const STATUS: Record<DenyCode, number> = {
  not_signed_in: 401, session_locked: 423, no_device_proof: 401, device_revoked: 401, device_pending: 401, stale_request: 401,
  replayed: 401, bad_signature: 401, outside_office: 403, not_allowed: 403, not_found: 404, bad_request: 400,
};

export type OfficeCtx = {
  sql: postgres.Sql;
  session: SessionRow;
  user: { id: string; name: string; role: Role; teamId: string | null; teamName: string | null };
  device: { id: string; label: string };
  network: { id: string; label: string };
  ip: string;
  body: unknown;
  url: URL;
};

export type LogSpec = { action: string; studentId?: string | null; detail?: Record<string, unknown> };

export type OfficeResult = { status?: number; body: Record<string, unknown>; log?: LogSpec | null };

/** Thrown from a handler to refuse with a register entry. */
export class Refusal extends Error {
  constructor(public code: DenyCode, public log: LogSpec, public extra: Record<string, unknown> = {}) {
    super(code);
  }
}

type Handler<P> = (ctx: OfficeCtx, params: P) => Promise<OfficeResult>;
type Options = { roles?: Role[]; ignoreSimulatedOutside?: boolean; action?: string };

export const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

function json(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** The database didn't answer after retries. Nothing was written. */
export function waking(e?: unknown) {
  if (e && !(e instanceof DbWaking) && !isConnectError(e)) throw e;
  return json(503, { error: "waking", message: "Waking up the demo database. Try again in a few seconds." });
}

/** For routes outside the office gate: wait for the database, answer 503 waking if it never comes. */
export function withDb<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      await ensureDb(1);
      return await fn(...args);
    } catch (e) {
      if (e instanceof DbWaking || isConnectError(e)) return waking(e);
      console.error("route failed", e instanceof Error ? e.message : "unknown");
      return json(500, { error: "server_error", message: "Something went wrong on the server. Try again." });
    }
  };
}

/** Marker the route test looks for. */
export const OFFICE_GATE = Symbol.for("educrm.withOffice");

/**
 * Wraps every /api/office route. Steps, in order:
 * 1 session, 2 device, 3 time, nonce and signature, 4 office network, 5 role (ownership in the handler), 6 register entry.
 */
export function withOffice<P = Record<string, string>>(handler: Handler<P>, opts: Options = {}) {
  const wrapped = async (req: NextRequest, routeCtx: { params: Promise<P> }) => {
    let sql: postgres.Sql;
    try { sql = await ensureDb(1); } catch (e) { return waking(e); }
    const url = new URL(req.url);
    const ip = clientIp(req.headers, env.onVercel());
    const action = opts.action ?? `${req.method} ${url.pathname}`;
    let session: SessionRow | null = null;
    let deviceId: string | null = null;

    const deny = async (code: DenyCode, log?: LogSpec, extra: Record<string, unknown> = {}) => {
      const entry = await appendLog({
        actorId: session?.user_id ?? null,
        actorRole: session?.role ?? null,
        deviceId,
        ip,
        action: log?.action ?? action,
        studentId: log?.studentId ?? null,
        outcome: "denied",
        detail: { code, ...(log?.detail ?? {}) },
      }, sql);
      return json(STATUS[code], { error: code, message: MESSAGES[code], entry, ...extra });
    };

    try {
      // 1. Session
      session = await loadSession(req);
      if (!session) return await deny("not_signed_in");
      if (session.locked_at) return await deny("session_locked", undefined, { reason: session.locked_reason });

      // 2. Device matches the session and is active
      const hDevice = req.headers.get("x-device");
      const hTs = req.headers.get("x-ts");
      const hNonce = req.headers.get("x-nonce");
      const hSig = req.headers.get("x-sig");
      if (!hDevice || !hTs || !hNonce || !hSig || !session.device_id) return await deny("no_device_proof");
      if (hDevice !== session.device_id) return await deny("no_device_proof", { action, detail: { reason: "device_mismatch" } });
      deviceId = session.device_id;
      const [device] = await sql<{ id: string; label: string; status: string; public_key_jwk: JsonWebKey }[]>`
        select id, label, status, public_key_jwk from devices where id = ${deviceId}`;
      if (!device) return await deny("no_device_proof");
      if (device.status !== "active") return await deny(device.status === "pending" ? "device_pending" : "device_revoked");

      // 3. Time window, nonce unused, signature valid
      const ts = Number(hTs);
      if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > SIG_WINDOW_MS) return await deny("stale_request");
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(hNonce)) return await deny("no_device_proof");
      const used = await sql`select 1 from request_nonces where nonce = ${hNonce}`;
      if (used.length) return await deny("replayed");
      const raw = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
      const text = await signedText(req.method, url.pathname + url.search, hTs, hNonce, raw);
      if (!(await verifySignature(device.public_key_jwk, text, hSig))) return await deny("bad_signature");
      const fresh = await sql`insert into request_nonces (nonce, expires_at) values (${hNonce}, now() + interval '5 minutes') on conflict do nothing returning nonce`;
      if (!fresh.length) return await deny("replayed");

      // 4. Office network, and not simulated outside
      const nets = await sql<{ id: string; label: string; cidr: string }[]>`
        select id, label, cidr from office_networks where active and (expires_at is null or expires_at > now())`;
      const network = nets.find((n) => ipInCidr(ip, n.cidr));
      const simulated = session.simulated_outside && !opts.ignoreSimulatedOutside;
      if (!network || simulated) {
        const notified = await alertOutside(sql, session, ip, simulated);
        return await deny("outside_office", { action, detail: { simulated } }, { notified, simulated, reviewerMode: env.reviewerMode() });
      }

      // 5. Role (ownership is checked inside the handler with the scope helpers)
      if (opts.roles && !opts.roles.includes(session.role)) return await deny("not_allowed");

      let body: unknown = null;
      if (raw) {
        try { body = JSON.parse(raw); } catch { return await deny("bad_request"); }
      }

      await sql`update devices set last_seen_at = now() where id = ${device.id}`;
      if (Math.random() < 0.02) await sql`delete from request_nonces where expires_at < now()`;

      const ctx: OfficeCtx = {
        sql, session, ip, body, url,
        user: { id: session.user_id, name: session.name, role: session.role, teamId: session.team_id, teamName: session.team_name },
        device: { id: device.id, label: device.label },
        network: { id: network.id, label: network.label },
      };
      const params = (await routeCtx.params) as P;
      const result = await handler(ctx, params);

      // 6. Register entry
      let entry: number | undefined;
      if (result.log) {
        entry = await appendLog({
          actorId: session.user_id, actorRole: session.role, deviceId: device.id, ip,
          action: result.log.action, studentId: result.log.studentId ?? null, outcome: "allowed", detail: result.log.detail,
        }, sql);
      }
      return json(result.status ?? 200, entry ? { ...result.body, entry } : result.body);
    } catch (e) {
      if (e instanceof Refusal) return await deny(e.code, e.log, e.extra);
      if (e instanceof DbWaking || isConnectError(e)) return waking(e);
      console.error("office route failed", action, e instanceof Error ? e.message : "unknown");
      return json(500, { error: "server_error", message: "Something went wrong on the server. Try again." });
    }
  };
  (wrapped as unknown as Record<symbol, boolean>)[OFFICE_GATE] = true;
  return wrapped;
}

async function alertOutside(sql: postgres.Sql, s: SessionRow, ip: string, simulated: boolean): Promise<string | null> {
  const [lead] = await sql<{ name: string }[]>`
    select name from users where role = 'lead' and team_id is not distinct from ${s.team_id} and active limit 1`;
  const recent = await sql`select 1 from alerts where kind = 'outside_office' and user_id = ${s.user_id} and created_at > now() - interval '10 minutes'`;
  if (!recent.length) {
    await sql`insert into alerts (kind, severity, team_id, user_id, detail)
      values ('outside_office', 'warning', ${s.team_id}, ${s.user_id},
        ${`${s.name} tried to open student data outside the office${simulated ? " (simulated for reviewers)" : ""}. Blocked.`})`;
  }
  void ip;
  return lead ? `${lead.name}, team lead` : null;
}
