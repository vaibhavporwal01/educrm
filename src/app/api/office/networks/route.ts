import { withOffice, Refusal } from "@/lib/gate";
import { NetworkBody } from "@/lib/overview";

export const runtime = "nodejs";

/** Manager switches off an office network. The one in use can't be switched off from itself. */
export const POST = withOffice(async (ctx) => {
  const { sql } = ctx;
  const action = "remove_network";
  const p = NetworkBody.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "bad_body" } });
  if (p.data.networkId === ctx.network.id) {
    throw new Refusal("bad_request", { action, detail: { reason: "current_network" } }, { message: "This is the network you are on. Switch it off from another office network." });
  }
  const r = await sql<{ label: string }[]>`update office_networks set active = false where id = ${p.data.networkId} and active returning label`;
  if (!r.length) throw new Refusal("not_found", { action, detail: { networkId: p.data.networkId } });
  return { body: { ok: true }, log: { action, detail: { label: r[0].label } } };
}, { roles: ["manager"] });
