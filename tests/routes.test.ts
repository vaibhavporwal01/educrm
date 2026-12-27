import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { OFFICE_GATE } from "@/lib/gate";

function routeFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? routeFiles(p) : e.name === "route.ts" ? [p] : [];
  });
}

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const files = routeFiles(path.resolve("src/app/api/office"));

describe("every office route is wrapped in withOffice", () => {
  it("finds the office routes", () => {
    expect(files.length).toBeGreaterThanOrEqual(5);
  });
  for (const f of files) {
    it(path.relative("src/app", f), async () => {
      const mod = (await import(f)) as Record<string, unknown>;
      const handlers = METHODS.filter((m) => m in mod);
      expect(handlers.length).toBeGreaterThan(0);
      for (const m of handlers) {
        expect((mod[m] as Record<symbol, unknown>)[OFFICE_GATE], `${m} in ${f} must be withOffice(...)`).toBe(true);
      }
    });
  }
  it("has no export route anywhere", () => {
    const all = routeFiles(path.resolve("src/app/api"));
    expect(all.some((f) => /export|download|dump/i.test(f))).toBe(false);
  });
});
