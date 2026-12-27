import "server-only";
import type postgres from "postgres";
import type { OfficeCtx } from "./gate";
import { Refusal } from "./gate";
import { UUID_RE } from "./scope";

export const OPEN_MAX = 25;

/** Which team a lead or manager is looking at. Leads only ever get their own team. */
export function teamFilter(user: OfficeCtx["user"], asked: string | null): string | null {
  if (user.role === "lead") return user.teamId;
  if (asked && UUID_RE.test(asked)) return asked;
  return null; // manager, all teams
}

export type Suggestion = { id: string; name: string; reason: string } | null;

/**
 * Allocation rule: counsellors who speak the language, then fewest open students, then longest since last assignment.
 * Nobody on break or on leave, nobody over 25 open students.
 */
export async function suggestCounsellor(sql: postgres.Sql, teamId: string | null, language: string): Promise<Suggestion> {
  const [c] = await sql<{ id: string; name: string; open: number }[]>`
    select u.id, u.name,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage not in ('enrolled', 'lost')) as open
    from users u
    where u.role = 'counsellor' and u.active and u.availability = 'available' and ${language} = any(u.languages)
      and (${teamId}::uuid is null or u.team_id = ${teamId})
      and (select count(*) from students s where s.owner_id = u.id and s.stage not in ('enrolled', 'lost')) < ${OPEN_MAX}
    order by open asc, u.last_assigned_at asc nulls first, u.name
    limit 1`;
  return c ? { id: c.id, name: c.name, reason: `Speaks ${language}, ${c.open} open students` } : null;
}

/** Loads a counsellor the caller may hand students to. Leads: own team only. */
export async function loadTarget(sql: postgres.Sql, user: OfficeCtx["user"], id: string, action: string, studentId: string) {
  if (!UUID_RE.test(id)) throw new Refusal("bad_request", { action, studentId, detail: { reason: "bad_counsellor" } });
  const [c] = await sql<{ id: string; name: string; team_id: string | null; availability: string; languages: string[] }[]>`
    select id, name, team_id, availability, languages from users
    where id = ${id} and role = 'counsellor' and active and (${user.role === "manager"} or team_id = ${user.teamId})`;
  if (!c) throw new Refusal("not_found", { action, studentId, detail: { reason: "counsellor_out_of_scope" } });
  if (c.availability !== "available") {
    throw new Refusal("bad_request", { action, studentId, detail: { reason: "counsellor_unavailable" } },
      { message: `${c.name} is ${c.availability === "on_leave" ? "on leave" : "on a break"}. New students don't go to anyone who is away.` });
  }
  return c;
}
