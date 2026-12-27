import { withOffice } from "@/lib/gate";

export const runtime = "nodejs";

/** For the break-in test: one student id this person may NOT open, and one they may. Ids only, no names. */
export const GET = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const [mine] = user.role === "counsellor"
    ? await sql<{ id: string }[]>`select id from students where owner_id = ${user.id} order by last_contact_at desc nulls last limit 1`
    : user.role === "lead" ? await sql<{ id: string }[]>`select id from students where team_id = ${user.teamId} order by last_contact_at desc nulls last limit 1`
    : await sql<{ id: string }[]>`select id from students order by last_contact_at desc nulls last limit 1`;
  const [other] = user.role === "counsellor"
    ? await sql<{ id: string }[]>`select id from students where owner_id is distinct from ${user.id} order by created_at limit 1`
    : user.role === "lead" ? await sql<{ id: string }[]>`select id from students where team_id is distinct from ${user.teamId} order by created_at limit 1`
    : [];
  return { body: { mine: mine?.id ?? null, notMine: other?.id ?? null }, log: null };
});
