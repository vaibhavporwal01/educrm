// Request signing format, shared by the browser helper and the server gate.

export const SIG_WINDOW_MS = 120_000;

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const h = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signedText(method: string, pathWithQuery: string, ts: string, nonce: string, body: string): Promise<string> {
  return [method.toUpperCase(), pathWithQuery, ts, nonce, await sha256Hex(body)].join("\n");
}

export const ECDSA = { name: "ECDSA", namedCurve: "P-256" } as const;
export const ECDSA_SIGN = { name: "ECDSA", hash: "SHA-256" } as const;

export async function verifySignature(publicJwk: JsonWebKey, text: string, sigB64url: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("jwk", publicJwk, ECDSA, false, ["verify"]);
    return await crypto.subtle.verify(ECDSA_SIGN, key, fromB64url(sigB64url), new TextEncoder().encode(text));
  } catch {
    return false;
  }
}

/** Only these public key fields are stored. */
export function cleanPublicJwk(jwk: unknown): JsonWebKey | null {
  if (!jwk || typeof jwk !== "object") return null;
  const j = jwk as Record<string, unknown>;
  if (j.kty !== "EC" || j.crv !== "P-256" || typeof j.x !== "string" || typeof j.y !== "string" || "d" in j) return null;
  return { kty: "EC", crv: "P-256", x: j.x, y: j.y };
}
