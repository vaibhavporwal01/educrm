// Finds phone numbers and emails inside free text. Pure functions, shared by server and client.

export type Found = { kind: "phone" | "email"; value: string };

const DEV_DIGITS = /[\u0966-\u096F]/g;
const toLatin = (s: string) => s.replace(DEV_DIGITS, (c) => String(c.charCodeAt(0) - 0x0966));

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// A run that starts with + ( or a digit, allows spaces, dots, dashes and brackets, and ends with a digit.
const RUN = /\+?\(?\d[\d\s().\-]{6,24}\d/g;
const MONEY_BEFORE = /(₹|rs\.?|inr|rupees?)\s*$/i;
const MONEY_AFTER = /^\s*(\/-|rupees?|rs\b|inr\b|lakh|lac|crore)/i;

type Hit = { start: number; end: number; kind: "phone" | "email"; value: string };

function findHits(original: string): Hit[] {
  // Devanagari digits are single UTF-16 units, so positions in the Latin copy match the original.
  const text = toLatin(original);
  const hits: Hit[] = [];
  for (const m of text.matchAll(EMAIL)) hits.push({ start: m.index!, end: m.index! + m[0].length, kind: "email", value: m[0] });
  for (const m of text.matchAll(RUN)) {
    let raw = m[0];
    let start = m.index!;
    // Trim trailing separators kept by the pattern.
    raw = raw.replace(/[\s().\-]+$/, "");
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 13) continue;
    if (/^\(/.test(raw) && !raw.includes(")")) { raw = raw.slice(1); start += 1; }
    const end = start + raw.length;
    if (hits.some((h) => start < h.end && end > h.start)) continue;
    if (MONEY_BEFORE.test(text.slice(Math.max(0, start - 8), start))) continue;
    if (MONEY_AFTER.test(text.slice(end, end + 8))) continue;
    // Dates and amounts with group separators like 1,25,000 never reach here: commas are not allowed in a run.
    hits.push({ start, end, kind: "phone", value: digits.length === 10 ? digits : "+" + digits });
  }
  return hits.sort((a, b) => a.start - b.start);
}

/** Replaces numbers and emails with [[sealed:phone]] / [[sealed:email]] and returns what was found. */
export function sealText(text: string): { text: string; found: Found[] } {
  const hits = findHits(text);
  let out = "";
  let at = 0;
  for (const h of hits) {
    out += text.slice(at, h.start) + `[[sealed:${h.kind}]]`;
    at = h.end;
  }
  out += text.slice(at);
  return { text: out, found: hits.map(({ kind, value }) => ({ kind, value })) };
}

export function containsContact(text: string): boolean {
  return findHits(text).length > 0;
}

export const OUTBOUND_BLOCK_MESSAGE = "Personal contact details can't be sent. Students reach you through EduCRM.";

/** Splits stored text into plain parts and sealed markers for rendering. */
export function splitSealed(text: string): Array<{ text: string } | { sealed: "phone" | "email" }> {
  const parts: Array<{ text: string } | { sealed: "phone" | "email" }> = [];
  const re = /\[\[sealed:(phone|email)\]\]/g;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > at) parts.push({ text: text.slice(at, m.index) });
    parts.push({ sealed: m[1] as "phone" | "email" });
    at = m.index! + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}
