import { describe, expect, it } from "vitest";
import { containsContact, sealText, splitSealed } from "@/lib/seal";

describe("sealing text", () => {
  it("seals a plain 10 digit number in English", () => {
    const r = sealText("Please call my father on 9876543210 after 6");
    expect(r.text).toBe("Please call my father on [[sealed:phone]] after 6");
    expect(r.found).toEqual([{ kind: "phone", value: "9876543210" }]);
  });

  it("seals the Hinglish message from the reference", () => {
    const r = sealText("Ma'am scholarship form kab tak bharna hai? Papa ka number bhi le lijiye, 00000 48874");
    expect(r.text).toBe("Ma'am scholarship form kab tak bharna hai? Papa ka number bhi le lijiye, [[sealed:phone]]");
    expect(r.found[0].value).toBe("0000048874");
  });

  it("turns Hindi digits into Latin and seals them", () => {
    const r = sealText("मेरा नंबर ९८७६५ ४३२१० है");
    expect(r.text).toBe("मेरा नंबर [[sealed:phone]] है");
    expect(r.found[0].value).toBe("9876543210");
  });

  it.each([
    ["+91 98765 43210", "+919876543210"],
    ["+91-98765-43210", "+919876543210"],
    ["(+91) 98765.43210", "+919876543210"],
    ["098765 43210", "09876543210"],
    ["98-765-432-10", "9876543210"],
    ["+91 (987) 654 3210", "+919876543210"],
  ])("seals spaced and dashed number %s", (input, value) => {
    const r = sealText(`call ${input} now`);
    expect(r.text).toBe("call [[sealed:phone]] now");
    expect(r.found[0].value).toBe(value);
  });

  it("seals emails and keeps the rest", () => {
    const r = sealText("Mail me at riya.sharma+adm@gmail.com or riya@example.co.in, thanks");
    expect(r.text).toBe("Mail me at [[sealed:email]] or [[sealed:email]], thanks");
    expect(r.found.map((f) => f.kind)).toEqual(["email", "email"]);
  });

  it("seals a number and an email in one message", () => {
    const r = sealText("9876543210 / a.b@c.com");
    expect(r.text).toBe("[[sealed:phone]] / [[sealed:email]]");
  });

  it.each([
    "The fee is ₹1,25,000 per year",
    "Fee ₹ 1250000000 total",
    "Rs. 2500000000 including hostel",
    "Pay 1250000000 rupees",
    "Pay 3500000000/- by March",
    "Reference number 482913",
    "Roll no 12345678",
    "Application ID 2026-1234",
    "Exam on 27-12-2026 at 10:30",
    "Scored 98.6 percentile in CAT 2026",
    "INR 12,50,000 for two years",
  ])("does not seal money, dates or short references: %s", (text) => {
    expect(sealText(text).found).toEqual([]);
    expect(containsContact(text)).toBe(false);
  });

  it("does not seal 14 or more digits as a phone", () => {
    expect(sealText("Card 12345678901234").found).toEqual([]);
  });

  it("blocks outbound text with a contact", () => {
    expect(containsContact("WhatsApp me on 98765 43210")).toBe(true);
    expect(containsContact("my mail is me@example.com")).toBe(true);
    expect(containsContact("See you at 5 PM")).toBe(false);
  });

  it("splits stored text for rendering", () => {
    expect(splitSealed("a [[sealed:phone]] b")).toEqual([{ text: "a " }, { sealed: "phone" }, { text: " b" }]);
  });
});
