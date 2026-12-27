import "server-only";
import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { db } from "./db";
import { env } from "./env";

export const SESSION_COOKIE = "edu_session";
export const SESSION_HOURS = 12;

export type Role = "counsellor" | "lead" | "manager";

export type SessionRow = {
  id_hash: string;
  user_id: string;
  device_id: string | null;
  simulated_outside: boolean;
  locked_at: Date | null;
  locked_reason: string | null;
  expires_at: Date;
  created_at: Date;
  name: string;
  role: Role;
  team_id: string | null;
  team_name: string | null;
  active: boolean;
  availability: string;
};

export function hashToken(token: string): string {
  return crypto.createHmac("sha256", env.sessionSecret()).update(token).digest("hex");
}

export function newToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function cookieOptions(maxAgeSeconds: number) {
  return { httpOnly: true, secure: true, sameSite: "strict" as const, path: "/", maxAge: maxAgeSeconds };
}

export async function createSession(userId: string): Promise<string> {
  const token = newToken();
  await db()`insert into sessions (id_hash, user_id, expires_at) values (${hashToken(token)}, ${userId}, now() + ${SESSION_HOURS + " hours"}::interval)`;
  return token;
}

export function readToken(req: NextRequest | Request): string | null {
  const anyReq = req as NextRequest;
  if (anyReq.cookies?.get) return anyReq.cookies.get(SESSION_COOKIE)?.value ?? null;
  const raw = req.headers.get("cookie") ?? "";
  const m = raw.split(/;\s*/).find((c) => c.startsWith(SESSION_COOKIE + "="));
  return m ? decodeURIComponent(m.slice(SESSION_COOKIE.length + 1)) : null;
}

export async function loadSession(req: NextRequest | Request): Promise<SessionRow | null> {
  const token = readToken(req);
  if (!token || token.length > 100) return null;
  const rows = await db()<SessionRow[]>`
    select s.id_hash, s.user_id, s.device_id, s.simulated_outside, s.locked_at, s.locked_reason, s.expires_at, s.created_at,
           u.name, u.role, u.team_id, t.name as team_name, u.active, u.availability
    from sessions s join users u on u.id = s.user_id left join teams t on t.id = u.team_id
    where s.id_hash = ${hashToken(token)} and s.expires_at > now()`;
  const s = rows[0];
  if (!s || !s.active) return null;
  return s;
}
