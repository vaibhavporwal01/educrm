// Analytics: totals only. One fact row per student comes from SQL; this file turns facts into the six blocks.
// Pure functions, no database access, so the rules can be unit tested.
import { z } from "zod";
import { inOfficeHours } from "./time";

export const MEASURES = ["applied", "enrolled", "enquiries", "first_reply"] as const;
export const GROUPS = ["source", "course", "language", "city", "intake", "counsellor"] as const;
export type Measure = (typeof MEASURES)[number];
export type Group = (typeof GROUPS)[number];

export const AnalyticsQuery = z.object({
  period: z.enum(["30", "90", "all"]).default("90"),
  course: z.string().trim().min(1).max(60).optional(),
  source: z.string().trim().min(1).max(60).optional(),
  team: z.string().trim().min(1).max(60).optional(), // team name, so no ids appear in the URL or the response
  measure: z.enum(MEASURES).default("applied"),
  group: z.enum(GROUPS).default("source"),
});

export type Fact = {
  source: string; course: string; language: string; city: string; intake: string; counsellor: string;
  stage: string; lost_reason: string | null; created_at: Date; reach: number; first_reply: number | null;
};

export const HIDE_UNDER = 5;
export const COMPARE_MIN = 20;
const STAGES = ["new", "contacted", "counselling", "applied", "enrolled"];
export const LOST_REASONS = ["Fee too high", "Chose another college", "Not eligible", "Location", "No response", "Not interested"];
export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const BLOCKS = [9, 11, 13, 15, 17, 19, 21]; // two-hour blocks shown on the heatmap, 9 AM to 11 PM IST
export const BUCKETS = [
  { key: "u15", label: "Under 15 min", test: (m: number | null) => m !== null && m < 15 },
  { key: "u60", label: "15 to 60 min", test: (m: number | null) => m !== null && m >= 15 && m < 60 },
  { key: "u240", label: "1 to 4 hours", test: (m: number | null) => m !== null && m >= 60 && m < 240 },
  { key: "o240", label: "Over 4 hours", test: (m: number | null) => m === null || m >= 240 },
];

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
};
const applied = (f: Fact) => f.reach >= 4;
const enrolled = (f: Fact) => f.reach >= 5;

/** A count shown to staff: under 5 is hidden. */
export function shown(n: number): number | null {
  return n < HIDE_UNDER ? null : n;
}

/** True when the 95% interval of the difference between two shares excludes zero. */
export function differs(k1: number, n1: number, k2: number, n2: number): boolean {
  if (n1 < COMPARE_MIN || n2 < COMPARE_MIN) return false;
  const p1 = k1 / n1, p2 = k2 / n2;
  const se = Math.sqrt((p1 * (1 - p1)) / n1 + (p2 * (1 - p2)) / n2);
  if (se === 0) return p1 !== p2;
  return Math.abs(p1 - p2) > 1.96 * se;
}

function istParts(d: Date) {
  const t = new Date(d.getTime() + 330 * 60000);
  return { dow: (t.getUTCDay() + 6) % 7, h: t.getUTCHours() }; // Monday = 0
}

const LOST_WORDS: Record<string, string> = {
  "Fee too high": "over fees", "Chose another college": "for another college", "Not eligible": "because they were not eligible",
  Location: "over location", "No response": "after they stopped responding", "Not interested": "because they lost interest",
};
const BLOCK_WORDS = (h: number) => `${h % 12 || 12}${h < 12 ? " AM" : " PM"} to ${(h + 2) % 12 || 12}${h + 2 < 12 || h + 2 === 24 ? " AM" : " PM"}`;

export type Finding = { title: string; detail: string };

export function buildAnalytics(facts: Fact[], weekly: { week: Date; n: number }[], opts: { measure: Measure; group: Group; now?: Date }) {
  const now = opts.now ?? new Date();
  const total = facts.length;
  if (total < HIDE_UNDER) return { total: null, tooFew: true as const };

  // 1. How far students get: reached each stage, share of the stage before.
  const reached = STAGES.map((_, i) => facts.filter((f) => f.reach >= i + 1).length);
  const funnel = STAGES.map((stage, i) => ({
    stage, count: shown(reached[i]),
    share: i === 0 || reached[i - 1] < HIDE_UNDER || reached[i] < HIDE_UNDER ? null : pct(reached[i], reached[i - 1]),
  }));

  // 2. First reply time against share who applied. Enquiries over 30 days old, walk-ins left out.
  const old = facts.filter((f) => f.created_at.getTime() < now.getTime() - 30 * 86400000 && f.source !== "Walk-in");
  const replyRaw = BUCKETS.map((b) => {
    const g = old.filter((f) => b.test(f.first_reply));
    return { label: b.label, n: g.length, k: g.filter(applied).length };
  });
  const reply = replyRaw.map((r) => ({
    label: r.label, n: shown(r.n), share: r.n < COMPARE_MIN ? null : pct(r.k, r.n), tooFew: r.n >= HIDE_UNDER && r.n < COMPARE_MIN,
  }));

  // 3. Enquiries each week, last 12.
  const weeks = weekly.map((w) => ({ week: w.week.toISOString(), n: w.n }));

  // 4. Weekday by two-hour heatmap, IST.
  const heat = DAYS.map(() => BLOCKS.map(() => 0));
  let closed = 0;
  for (const f of facts) {
    const { dow, h } = istParts(f.created_at);
    const bi = BLOCKS.findIndex((b) => h >= b && h < b + 2);
    if (bi >= 0) heat[dow][bi]++;
    if (!inOfficeHours(f.created_at)) closed++;
  }
  const outside = total - heat.flat().reduce((a, b) => a + b, 0);

  // 5. Compare: measure by group, both from a fixed list.
  const key = (f: Fact) => f[opts.group];
  const groups = new Map<string, Fact[]>();
  for (const f of facts) groups.set(key(f), [...(groups.get(key(f)) ?? []), f]);
  const compare = [...groups.entries()]
    .map(([label, g]) => {
      const n = g.length;
      let value: number | null;
      if (opts.measure === "applied") value = pct(g.filter(applied).length, n);
      else if (opts.measure === "enrolled") value = pct(g.filter(enrolled).length, n);
      else if (opts.measure === "enquiries") value = n;
      else value = median(g.filter((f) => f.source !== "Walk-in" && f.first_reply !== null).map((f) => f.first_reply!));
      if (n < HIDE_UNDER) return { label: null, n: null, value: null, hidden: true, tooFew: true };
      if (n < COMPARE_MIN && opts.measure !== "enquiries") return { label, n, value: null, hidden: false, tooFew: true };
      return { label, n, value, hidden: false, tooFew: false };
    })
    .sort((a, b) => Number(a.hidden) - Number(b.hidden) || Number(a.tooFew) - Number(b.tooFew) || (opts.measure === "first_reply" ? (a.value ?? 1e9) - (b.value ?? 1e9) : (b.value ?? -1) - (a.value ?? -1)) || (b.n ?? 0) - (a.n ?? 0));
  // Hidden groups are merged into one line so their number and labels don't show.
  const hiddenCount = compare.filter((c) => c.hidden).length;
  const compareRows = [...compare.filter((c) => !c.hidden).slice(0, 12), ...(hiddenCount ? [{ label: null, n: null, value: null, hidden: true, tooFew: true, groups: hiddenCount }] : [])];

  // 6. Lost reasons.
  const lost = facts.filter((f) => f.stage === "lost");
  const lostRows = LOST_REASONS.map((r) => ({ reason: r, n: lost.filter((f) => f.lost_reason === r).length }))
    .sort((a, b) => b.n - a.n)
    .map((r) => ({ reason: r.reason, n: shown(r.n), share: r.n < HIDE_UNDER ? null : pct(r.n, lost.length) }));

  // What stands out: up to 3 sentences from rules, worded as a link, never a cause.
  const findings: Finding[] = [];
  const fast = replyRaw[0];
  const slow = { n: replyRaw[2].n + replyRaw[3].n, k: replyRaw[2].k + replyRaw[3].k };
  if (differs(fast.k, fast.n, slow.k, slow.n)) {
    const p1 = pct(fast.k, fast.n), p2 = pct(slow.k, slow.n);
    findings.push(p1 > p2
      ? { title: `Reply within 15 minutes and ${p1}% apply. After an hour, ${p2}% do.`, detail: `Walk-ins left out, since they get a reply on the spot. ${fast.n} and ${slow.n} students. A link, not proof.` }
      : { title: `Students first answered after an hour applied more often: ${p2}% against ${p1}%.`, detail: `Walk-ins left out. ${slow.n} and ${fast.n} students. A link, not proof.` });
  }
  if (total >= COMPARE_MIN && closed >= HIDE_UNDER) {
    let best = { d: 0, b: 0, n: -1 };
    heat.forEach((row, d) => row.forEach((n, b) => { if (n > best.n) best = { d, b, n }; }));
    findings.push({
      title: `${pct(closed, total)}% of enquiries come when the office is closed.`,
      detail: `${closed} of ${total}. Busiest: ${["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][best.d]}, ${BLOCK_WORDS(BLOCKS[best.b])}.`,
    });
  }
  const topLost = LOST_REASONS.map((r) => ({ r, n: lost.filter((f) => f.lost_reason === r).length })).sort((a, b) => b.n - a.n);
  if (lost.length >= COMPARE_MIN && topLost[1].n >= HIDE_UNDER) {
    const n2 = topLost[0].n + topLost[1].n;
    findings.push({ title: `${pct(n2, lost.length)}% of lost students left ${LOST_WORDS[topLost[0].r]} or ${LOST_WORDS[topLost[1].r]}.`, detail: `${n2} of ${lost.length}.` });
  }
  if (findings.length < 3) {
    // Best source against all others, by share who applied.
    const bySource = [...new Set(facts.map((f) => f.source))].map((s) => {
      const g = facts.filter((f) => f.source === s), rest = facts.filter((f) => f.source !== s);
      return { s, n: g.length, k: g.filter(applied).length, rn: rest.length, rk: rest.filter(applied).length };
    }).filter((x) => x.n >= COMPARE_MIN && x.rn >= COMPARE_MIN && differs(x.k, x.n, x.rk, x.rn) && x.k / x.n > x.rk / x.rn)
      .sort((a, b) => b.k / b.n - a.k / a.n);
    if (bySource[0]) {
      const x = bySource[0];
      findings.push({ title: `${x.s} enquiries apply more often: ${pct(x.k, x.n)}% against ${pct(x.rk, x.rn)}% from other sources.`, detail: `${x.n} and ${x.rn} students. A link, not proof.` });
    }
  }

  return {
    total, tooFew: false as const,
    funnel, reply, replyOld: shown(old.length), weeks,
    heat: heat.map((row) => row), outsideBlocks: outside,
    compare: compareRows, lost: lostRows, lostTotal: shown(lost.length),
    findings: findings.slice(0, 3),
  };
}
