import "server-only";
import crypto from "node:crypto";
import { env } from "./env";
import { UUID_RE } from "./scope";

/** A signed token that names one student, for the demo phone and web chat. Can't be forged without SESSION_SECRET. */
export function makeToken(kind: "phone" | "chat", studentId: string): string {
  const mac = crypto.createHmac("sha256", env.sessionSecret()).update(`${kind}:${studentId}`).digest("base64url").slice(0, 32);
  return `${studentId}.${mac}`;
}

export function readToken(kind: "phone" | "chat", token: string | null | undefined): string | null {
  if (!token || token.length > 100) return null;
  const [id, mac] = token.split(".");
  if (!id || !mac || !UUID_RE.test(id)) return null;
  const want = makeToken(kind, id).split(".")[1];
  const a = Buffer.from(mac), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? id : null;
}
