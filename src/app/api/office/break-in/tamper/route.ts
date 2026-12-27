import { withOffice } from "@/lib/gate";

export const runtime = "nodejs";

/** Break-in test 7: the server really runs an UPDATE on the register and reports the database's refusal. */
export const POST = withOffice(async (ctx) => {
  let refusal: string | null = null;
  try {
    await ctx.sql`update access_log set outcome = 'allowed', detail = '{"edited": true}' where id = (select min(id) from access_log)`;
  } catch (e) {
    refusal = e instanceof Error ? e.message : "refused";
  }
  const [{ ok }] = await ctx.sql<{ ok: boolean }[]>`select ok from verify_access_log()`;
  return {
    status: refusal ? 409 : 500,
    body: refusal ? { error: "register_append_only", message: refusal, chainOk: ok } : { error: "edit_went_through", chainOk: ok },
    log: { action: "edit_register_attempt", detail: { refused: !!refusal } },
  };
});
