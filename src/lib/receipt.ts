import "server-only";
import crypto from "node:crypto";
import type postgres from "postgres";
import { env } from "./env";
import { firstName } from "./present";

const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
const DAYS = 7;

/** Only a keyed hash of the token is stored, so a copy of the database can't open receipts. */
function tokenHash(token: string) {
  return crypto.createHmac("sha256", env.sessionSecret()).update("receipt:" + token).digest("hex");
}

export async function createReceiptToken(sql: postgres.Sql, studentId: string): Promise<string> {
  const token = crypto.randomBytes(24).toString("base64url");
  await sql`insert into receipt_tokens (token_hash, student_id, expires_at) values (${tokenHash(token)}, ${studentId}, now() + ${DAYS + " days"}::interval)`;
  return token;
}

export async function studentForToken(sql: postgres.Sql, token: string): Promise<string | null> {
  if (!TOKEN_RE.test(token)) return null;
  const [r] = await sql<{ student_id: string }[]>`select student_id from receipt_tokens where token_hash = ${tokenHash(token)} and expires_at > now()`;
  return r?.student_id ?? null;
}

export type ReceiptRow = { who: string; role: string; why: string; lastAt: Date; times: number };

/** Who opened the record: first name, role, why, last time, count. Never ids, never other students. */
export async function receiptView(sql: postgres.Sql, studentId: string) {
  const [s] = await sql<{ name: string; owner_id: string | null; consent_status: string; consent_at: Date | null; consent_channels: string[]; source: string }[]>`
    select name, owner_id, consent_status, consent_at, consent_channels, source from students where id = ${studentId}`;
  const rows = await sql<{ actor_id: string; name: string; role: string; last_at: Date; first_at: Date; times: number }[]>`
    select a.actor_id, u.name, u.role, max(a.at) as last_at, min(a.at) as first_at, count(*)::int as times
    from access_log a join users u on u.id = a.actor_id
    where a.student_id = ${studentId} and a.action = 'open_record' and a.outcome = 'allowed'
    group by a.actor_id, u.name, u.role order by max(a.at) desc`;
  const why = (r: { actor_id: string; role: string }) =>
    r.actor_id === s.owner_id ? "Your counsellor"
      : r.role === "lead" ? "Team lead, checks replies are on time"
      : r.role === "manager" ? "Admissions manager"
      : "Counsellor on your team";
  const ROLE: Record<string, string> = { counsellor: "counsellor", lead: "team lead", manager: "manager" };
  return {
    firstName: firstName(s.name),
    consent: { status: s.consent_status, at: s.consent_at, channels: s.consent_channels },
    from: rows.length ? new Date(Math.min(...rows.map((r) => r.first_at.getTime()))) : null,
    to: rows.length ? rows[0].last_at : null,
    rows: rows.map((r): ReceiptRow => ({ who: firstName(r.name), role: ROLE[r.role] ?? "staff", why: why(r), lastAt: r.last_at, times: r.times })),
  };
}

/** The student stops all contact. Enforced by the gateway: sends and calls check consent on the server. */
export async function stopAllContact(sql: postgres.Sql, studentId: string): Promise<{ already: boolean }> {
  return sql.begin(async (tx) => {
    const [s] = await tx<{ consent_status: string; team_id: string | null; name: string }[]>`select consent_status, team_id, name from students where id = ${studentId} for update`;
    if (s.consent_status === "withdrawn") return { already: true };
    await tx`update students set consent_status = 'withdrawn', consent_channels = '{}', waiting_since = null, next_step = null, next_step_at = null where id = ${studentId}`;
    await tx`update follow_ups set done_at = now() where student_id = ${studentId} and done_at is null`;
    // Messages held for quiet hours are cancelled, not sent at 9 AM.
    await tx`update interactions set meta = meta || '{"cancelled": true}'::jsonb
      where student_id = ${studentId} and direction = 'out' and meta ? 'held_until' and (meta->>'held_until')::timestamptz > now()`;
    await tx`update calls set state = 'ended', ended_at = now(), ended_by = 'consent' where student_id = ${studentId} and state <> 'ended'`;
    await tx`insert into interactions (student_id, channel, direction, author_user_id, body_redacted, meta, provider_msg_id)
      values (${studentId}, 'note', 'internal', null, 'Stopped all contact from the access receipt. Nothing can be sent or called on any channel.',
        ${tx.json({ event: "consent_withdrawn" } as never)}, ${"receipt-stop-" + crypto.randomUUID()})`;
    await tx`insert into alerts (kind, severity, team_id, detail) values ('consent_withdrawn', 'info', ${s.team_id}, ${`${s.name} stopped all contact from the access receipt.`})`;
    return { already: false };
  });
}
