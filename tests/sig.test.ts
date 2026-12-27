import { describe, expect, it } from "vitest";
import { b64url, ECDSA, ECDSA_SIGN, signedText, verifySignature, cleanPublicJwk } from "@/lib/sig";

async function keys() {
  const pair = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { priv: pair.privateKey, jwk };
}
async function sign(priv: CryptoKey, text: string) {
  return b64url(await crypto.subtle.sign(ECDSA_SIGN, priv, new TextEncoder().encode(text)));
}

describe("request signatures", () => {
  it("accepts a correct signature", async () => {
    const k = await keys();
    const text = await signedText("GET", "/api/office/students?page=1", "1767000000000", "abcdefghijklmnop", "");
    expect(await verifySignature(k.jwk, text, await sign(k.priv, text))).toBe(true);
  });

  it("rejects a signature from another device's key", async () => {
    const a = await keys(), b = await keys();
    const text = await signedText("GET", "/api/office/queue", "1", "abcdefghijklmnop", "");
    expect(await verifySignature(a.jwk, text, await sign(b.priv, text))).toBe(false);
  });

  it("rejects a request changed after signing (other student, other body, other method)", async () => {
    const k = await keys();
    const text = await signedText("GET", "/api/office/students/aaa", "1", "abcdefghijklmnop", "");
    const sig = await sign(k.priv, text);
    expect(await verifySignature(k.jwk, await signedText("GET", "/api/office/students/bbb", "1", "abcdefghijklmnop", ""), sig)).toBe(false);
    expect(await verifySignature(k.jwk, await signedText("POST", "/api/office/students/aaa", "1", "abcdefghijklmnop", ""), sig)).toBe(false);
    expect(await verifySignature(k.jwk, await signedText("GET", "/api/office/students/aaa", "1", "abcdefghijklmnop", "{}"), sig)).toBe(false);
    expect(await verifySignature(k.jwk, await signedText("GET", "/api/office/students/aaa", "2", "abcdefghijklmnop", ""), sig)).toBe(false);
  });

  it("rejects garbage signatures and keys", async () => {
    const k = await keys();
    expect(await verifySignature(k.jwk, "x", "not-a-signature")).toBe(false);
    expect(await verifySignature({ kty: "EC" }, "x", "AAAA")).toBe(false);
  });

  it("stores only public key fields and refuses private keys", async () => {
    const k = await keys();
    expect(cleanPublicJwk(k.jwk)).toEqual({ kty: "EC", crv: "P-256", x: k.jwk.x, y: k.jwk.y });
    expect(cleanPublicJwk({ ...k.jwk, d: "secret" })).toBeNull();
    expect(cleanPublicJwk({ kty: "RSA" })).toBeNull();
  });
});
