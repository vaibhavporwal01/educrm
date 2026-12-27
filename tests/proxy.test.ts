import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

describe("security headers proxy", () => {
  it("sets a strict CSP and keeps the signed request headers untouched", () => {
    const req = new NextRequest("http://localhost/api/office/queue", { headers: { "x-nonce": "client-nonce-123456", "x-sig": "s", "x-ts": "1" } });
    const res = proxy(req);
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("no-store");
    // The rewritten request headers are passed to Next as x-middleware-request-* headers.
    const forwarded = res.headers.get("x-middleware-request-x-nonce");
    expect(forwarded === null || forwarded === "client-nonce-123456").toBe(true);
  });
});
