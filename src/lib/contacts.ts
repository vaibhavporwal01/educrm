import "server-only";
import crypto from "node:crypto";
import { env } from "./env";

export type ContactKind = "phone" | "email";

/** Phone: +91 and 10 digits when it looks Indian, else + and digits. Email: trimmed, lower case. */
export function normaliseContact(kind: ContactKind, value: string): string {
  if (kind === "email") return value.trim().toLowerCase();
  let d = toLatinDigits(value).replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = "91" + d;
  return "+" + d;
}

export function toLatinDigits(s: string): string {
  return s.replace(/[\u0966-\u096F]/g, (c) => String(c.charCodeAt(0) - 0x0966));
}

export function lookupHash(kind: ContactKind, value: string): string {
  return crypto.createHmac("sha256", env.contactHashKey()).update(kind + ":" + normaliseContact(kind, value)).digest("hex");
}

export function encryptContact(value: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", env.contactEncKey(), iv);
  const ct = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), ct.toString("base64")].join(":");
}

/** Only the gateway send function may call this. */
export function decryptContactForGateway(enc: string): string {
  const [v, iv, tag, ct] = enc.split(":");
  if (v !== "v1") throw new Error("Unknown contact format");
  const d = crypto.createDecipheriv("aes-256-gcm", env.contactEncKey(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64")), d.final()]).toString("utf8");
}

export function maskContact(kind: ContactKind, value: string): string {
  if (kind === "email") {
    const [local, domain] = normaliseContact("email", value).split("@");
    return `${(local || "?").slice(0, 1)}\u2022\u2022\u2022@${domain ?? ""}`;
  }
  const d = normaliseContact("phone", value).replace(/\D/g, "");
  return `\u2022\u2022\u2022\u2022\u2022 \u2022\u2022${d.slice(-3)}`;
}

export function last3(kind: ContactKind, value: string): string | null {
  if (kind !== "phone") return null;
  return normaliseContact("phone", value).slice(-3);
}

/** Everything needed to store one contact point. */
export function prepareContact(kind: ContactKind, value: string) {
  const norm = normaliseContact(kind, value);
  return { kind, enc_value: encryptContact(norm), value_hash: lookupHash(kind, norm), masked: maskContact(kind, norm), last3: last3(kind, norm) };
}
