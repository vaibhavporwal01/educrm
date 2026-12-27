import { describe, expect, it } from "vitest";
import { clientIp, ipInCidr, networkFor } from "@/lib/net";

describe("office network check", () => {
  it("matches IPv4 CIDR ranges", () => {
    expect(ipInCidr("10.20.30.40", "10.20.0.0/16")).toBe(true);
    expect(ipInCidr("10.21.30.40", "10.20.0.0/16")).toBe(false);
    expect(ipInCidr("203.0.113.9", "203.0.113.9/32")).toBe(true);
    expect(ipInCidr("203.0.113.10", "203.0.113.9/32")).toBe(false);
    expect(ipInCidr("192.168.1.200", "192.168.1.128/25")).toBe(true);
    expect(ipInCidr("192.168.1.100", "192.168.1.128/25")).toBe(false);
  });

  it("treats IPv4-mapped IPv6 as IPv4", () => {
    expect(ipInCidr("::ffff:203.0.113.9", "203.0.113.9/32")).toBe(true);
  });

  it("compares IPv6 by /64", () => {
    expect(ipInCidr("2401:4900:1c2a:5b10:aaaa:bbbb:cccc:dddd", "2401:4900:1c2a:5b10::/64")).toBe(true);
    expect(ipInCidr("2401:4900:1c2a:5b10::1", "2401:4900:1c2a:5b10:9:9:9:9/64")).toBe(true);
    expect(ipInCidr("2401:4900:1c2a:5b11::1", "2401:4900:1c2a:5b10::/64")).toBe(false);
    expect(ipInCidr("::1", "::1/128")).toBe(true);
    expect(ipInCidr("::2", "::1/128")).toBe(false);
  });

  it("never matches across families or on junk", () => {
    expect(ipInCidr("10.0.0.1", "::/0")).toBe(false);
    expect(ipInCidr("2401::1", "10.0.0.0/8")).toBe(false);
    expect(ipInCidr("not-an-ip", "10.0.0.0/8")).toBe(false);
    expect(ipInCidr("999.1.1.1", "0.0.0.0/0")).toBe(false);
  });

  it("saves /32 for IPv4 and /64 for IPv6 reviewer networks", () => {
    expect(networkFor("203.0.113.9")).toBe("203.0.113.9/32");
    expect(networkFor("2401:4900:1c2a:5b10::7")).toBe("2401:4900:1c2a:5b10::7/64");
  });

  it("on Vercel reads only the platform header, not a client-supplied one", () => {
    const h = new Headers({ "x-forwarded-for": "10.0.0.1", "x-vercel-forwarded-for": "203.0.113.50" });
    expect(clientIp(h, true)).toBe("203.0.113.50");
    expect(clientIp(new Headers({ "x-forwarded-for": "10.0.0.1" }), true)).toBe("");
  });
});
