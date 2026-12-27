import { withOffice } from "@/lib/gate";
import { studentScope } from "@/lib/scope";

export const runtime = "nodejs";

/** Filter choices for the current user. Names of staff and fixed lists only. */
export const GET = withOffice(async (ctx) => {
  const { sql, user } = ctx;
  const scope = studentScope(sql, user);
  const courses = await sql<{ v: string }[]>`select distinct course as v from students s where ${scope} order by 1`;
  const sources = await sql<{ v: string }[]>`select distinct source as v from students s where ${scope} order by 1`;
  const counsellors = user.role === "counsellor" ? [] : await sql<{ id: string; name: string }[]>`
    select id, name from users where role = 'counsellor' and active and (${user.role === "manager"} or team_id = ${user.teamId}) order by name`;
  return { body: { courses: courses.map((r) => r.v), sources: sources.map((r) => r.v), counsellors }, log: null };
});
