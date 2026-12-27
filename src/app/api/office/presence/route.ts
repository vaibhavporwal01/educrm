import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";

export const runtime = "nodejs";

/** The office strip asks this first. Passing the gate means student data may open. */
export const GET = withOffice(async (ctx) => ({
  body: {
    network: ctx.network.label,
    device: ctx.device.label,
    user: { name: ctx.user.name, role: ctx.user.role, teamName: ctx.user.teamName },
    reviewerMode: env.reviewerMode(),
    serverTime: Date.now(),
  },
  log: null,
}));

const Body = z.object({ outside: z.boolean() });

/** Leave office / Return to office (simulated for reviewers). Works while outside so the reviewer can come back. */
export const POST = withOffice(async (ctx) => {
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "presence" });
  if (!env.reviewerMode()) throw new Refusal("not_allowed", { action: p.data.outside ? "leave_office" : "return_office" });
  await ctx.sql`update sessions set simulated_outside = ${p.data.outside} where id_hash = ${ctx.session.id_hash}`;
  return { body: { outside: p.data.outside }, log: { action: p.data.outside ? "leave_office" : "return_office", detail: { simulated: true } } };
}, { ignoreSimulatedOutside: true });
