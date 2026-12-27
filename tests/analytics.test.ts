import { describe, expect, it } from "vitest";
import { buildAnalytics, differs, shown, type Fact } from "@/lib/analytics";

const now = new Date("2026-12-27T12:00:00Z");
function fact(p: Partial<Fact>): Fact {
  return { source: "WhatsApp", course: "BBA", language: "Hindi", city: "Pune", intake: "July 2027", counsellor: "A", stage: "new", lost_reason: null,
    created_at: new Date(now.getTime() - 40 * 86400000), reach: 1, first_reply: 10, ...p };
}

describe("analytics rules", () => {
  it("hides counts under 5", () => {
    expect(shown(4)).toBeNull();
    expect(shown(5)).toBe(5);
  });

  it("needs 20 in each group and a clear gap to call a difference", () => {
    expect(differs(10, 19, 1, 19)).toBe(false);
    expect(differs(10, 20, 10, 20)).toBe(false);
    expect(differs(16, 20, 2, 20)).toBe(true);
    expect(differs(11, 20, 9, 20)).toBe(false);
  });

  it("says there's not enough data rather than guessing", () => {
    const facts = Array.from({ length: 8 }, () => fact({}));
    const r = buildAnalytics(facts, [], { measure: "applied", group: "source", now });
    expect(r.tooFew).toBe(false);
    if (!r.tooFew) expect(r.findings).toEqual([]);
  });

  it("returns nothing at all under 5 students", () => {
    const r = buildAnalytics([fact({}), fact({})], [], { measure: "applied", group: "source", now });
    expect(r).toEqual({ total: null, tooFew: true });
  });

  it("finds the reply-speed link and leaves walk-ins out", () => {
    const fast = Array.from({ length: 30 }, (_, i) => fact({ first_reply: 5, reach: i < 18 ? 4 : 2 }));
    const slow = Array.from({ length: 30 }, (_, i) => fact({ first_reply: 300, reach: i < 4 ? 4 : 2 }));
    const walk = Array.from({ length: 30 }, () => fact({ source: "Walk-in", first_reply: 0, reach: 5 }));
    const r = buildAnalytics([...fast, ...slow, ...walk], [], { measure: "applied", group: "source", now });
    if (r.tooFew) throw new Error("expected data");
    expect(r.findings[0].title).toBe("Reply within 15 minutes and 60% apply. After an hour, 13% do.");
    expect(r.reply[0]).toMatchObject({ n: 30, share: 60 });
  });

  it("merges small groups into one line without labels", () => {
    const facts = [...Array.from({ length: 25 }, () => fact({ city: "Pune" })), fact({ city: "Agra" }), fact({ city: "Kota" })];
    const r = buildAnalytics(facts, [], { measure: "applied", group: "city", now });
    if (r.tooFew) throw new Error("expected data");
    expect(JSON.stringify(r.compare)).not.toMatch(/Agra|Kota/);
    expect(r.compare.at(-1)).toMatchObject({ hidden: true, groups: 2, label: null });
  });
});
