// Client IP and office network checks. IPv4 by CIDR, IPv6 by /64 (or a stricter prefix).

export function clientIp(headers: Headers, onVercel: boolean): string {
  if (onVercel) {
    // Set by the Vercel edge and not forwardable by the client.
    const v = headers.get("x-vercel-forwarded-for") ?? headers.get("x-real-ip") ?? "";
    return normaliseIp(v.split(",")[0].trim());
  }
  // Local and self-hosted: the Next server puts the socket address here.
  const xf = headers.get("x-forwarded-for") ?? "";
  return normaliseIp(xf.split(",")[0].trim() || "127.0.0.1");
}

export function normaliseIp(ip: string): string {
  let s = ip.trim().replace(/^\[|\]$/g, "");
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) s = mapped[1];
  return s;
}

function v4(ip: string): number | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((x) => x > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function v6(ip: string): bigint | null {
  if (!ip.includes(":")) return null;
  let s = ip.split("%")[0];
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const n = v4(tail[1]);
    if (n === null) return null;
    s = s.slice(0, -tail[1].length) + ((n >>> 16).toString(16)) + ":" + ((n & 0xffff).toString(16));
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 && head.length !== 8) return null;
  if (fill < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...rest];
  let out = BigInt(0);
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out = (out << BigInt(16)) + BigInt(parseInt(g, 16));
  }
  return out;
}

export function ipInCidr(ipRaw: string, cidr: string): boolean {
  const ip = normaliseIp(ipRaw);
  const [base, bitsRaw] = cidr.split("/");
  const a4 = v4(ip), b4 = v4(normaliseIp(base));
  if (a4 !== null && b4 !== null) {
    const bits = bitsRaw === undefined ? 32 : Number(bitsRaw);
    if (bits === 0) return true;
    const mask = bits >= 32 ? 0xffffffff : (~((1 << (32 - bits)) - 1)) >>> 0;
    return ((a4 & mask) >>> 0) === ((b4 & mask) >>> 0);
  }
  const a6 = v6(ip), b6 = v6(normaliseIp(base));
  if (a6 !== null && b6 !== null) {
    // IPv6 hosts rotate addresses inside a /64, so saved networks use /64. A longer saved prefix (like ::1/128) is honoured.
    const bits = Math.min(bitsRaw === undefined ? 64 : Number(bitsRaw), 128);
    if (bits === 0) return true;
    const shift = BigInt(128 - bits);
    return a6 >> shift === b6 >> shift;
  }
  return false;
}

/** The network to save when a reviewer registers: exact IPv4, or the /64 for IPv6. */
export function networkFor(ip: string): string {
  const n = normaliseIp(ip);
  if (v4(n) !== null) return `${n}/32`;
  if (v6(n) !== null) return `${n}/64`;
  throw new Error("Unrecognised IP address");
}
