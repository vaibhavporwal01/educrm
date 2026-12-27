import "server-only";
import crypto from "node:crypto";
import type postgres from "postgres";
import { env } from "./env";
import { ipInCidr, networkFor } from "./net";
import { hit, tooMany } from "./proof";

export const REVIEWER_NETWORK_EXPIRES = new Date("2026-12-29T00:00:00+05:30");

export function codeMatches(code: string): boolean {
  const want = env.reviewerCode();
  if (!want) return false;
  const a = crypto.createHash("sha256").update(code).digest();
  const b = crypto.createHash("sha256").update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Five wrong codes per account on one network, and per network, in 10 minutes.
 * Judges share demo accounts, so one judge's typos must not block the same account on another network.
 */
export async function codeRateLimited(sql: postgres.Sql, userId: string, ip: string): Promise<boolean> {
  return (await tooMany(sql, `code-user:${userId}:${ip}`, 5, 10)) || (await tooMany(sql, `code-ip:${ip}`, 5, 10));
}

export async function recordCodeTry(sql: postgres.Sql, userId: string, ip: string) {
  await hit(sql, `code-user:${userId}:${ip}`);
  await hit(sql, `code-ip:${ip}`);
}

/** Adds the caller's network as "Reviewer network" unless an active network already covers it. */
export async function addReviewerNetwork(sql: postgres.Sql, ip: string, userId: string): Promise<string> {
  const nets = await sql<{ cidr: string; label: string }[]>`select cidr, label from office_networks where active and (expires_at is null or expires_at > now())`;
  const covering = nets.find((n) => ipInCidr(ip, n.cidr));
  if (covering) return covering.label;
  await sql`insert into office_networks (label, cidr, expires_at, active, added_by) values ('Reviewer network', ${networkFor(ip)}, ${REVIEWER_NETWORK_EXPIRES}, true, ${userId})`;
  return "Reviewer network";
}
