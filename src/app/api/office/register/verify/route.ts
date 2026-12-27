import { withOffice } from "@/lib/gate";

export const runtime = "nodejs";

/** "Check the register": recomputes the whole hash chain in the database and reports the first broken entry, if any. */
export const POST = withOffice(async (ctx) => {
  const [r] = await ctx.sql<{ ok: boolean; checked: string; first_bad_id: string | null }[]>`select * from verify_access_log()`;
  const result = { ok: r.ok, checked: Number(r.checked), firstBadId: r.first_bad_id ? Number(r.first_bad_id) : null };
  return { body: result, log: { action: "verify_register", detail: { ok: result.ok, checked: result.checked } } };
});
