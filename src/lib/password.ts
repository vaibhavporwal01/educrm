import crypto from "node:crypto";

const N = 16384, r = 8, p = 1, LEN = 32;

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, LEN, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${h.toString("base64")}`;
}

export function checkPassword(pw: string, stored: string): boolean {
  const [alg, n, rr, pp, salt, hash] = stored.split("$");
  if (alg !== "scrypt") return false;
  const want = Buffer.from(hash, "base64");
  const got = crypto.scryptSync(pw, Buffer.from(salt, "base64"), want.length, { N: Number(n), r: Number(rr), p: Number(pp) });
  return crypto.timingSafeEqual(want, got);
}
