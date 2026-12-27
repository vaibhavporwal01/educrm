import { z } from "zod";
import { withOffice, Refusal } from "@/lib/gate";
import { UUID_RE } from "@/lib/scope";

export const runtime = "nodejs";

const Body = z.object({ userId: z.string().regex(UUID_RE), availability: z.enum(["available", "on_break", "on_leave"]) });

/** A lead marks a counsellor in their team as available, on break or on leave. Away counsellors get no new students. */
export const POST = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const action = "set_availability";
  const p = Body.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action, detail: { reason: "bad_body" } });
  const r = await sql<{ name: string }[]>`
    update users set availability = ${p.data.availability}
    where id = ${p.data.userId} and role = 'counsellor' and (${user.role === "manager"} or team_id = ${user.teamId}) returning name`;
  if (!r.length) throw new Refusal("not_found", { action, detail: { reason: "counsellor_out_of_scope" } });
  return { body: { ok: true }, log: { action, detail: { who: r[0].name, availability: p.data.availability } } };
}, { roles: ["lead", "manager"] });
