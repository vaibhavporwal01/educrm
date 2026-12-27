import "server-only";
import type postgres from "postgres";

export const MAX_OPEN = 25;

export type Allocation = { ownerId: string | null; teamId: string | null; reason: string | null; ownerName: string | null };

/**
 * Counsellors who speak the language, then fewest open students, then longest since last assignment.
 * Nobody on break or leave, nobody over 25 open. If no one fits, the student waits for the lead.
 */
export async function allocate(sql: postgres.Sql | postgres.TransactionSql, language: string): Promise<Allocation> {
  const rows = await sql<{ id: string; name: string; team_id: string; open: number }[]>`
    select u.id, u.name, u.team_id,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage not in ('enrolled', 'lost')) as open
    from users u
    where u.role = 'counsellor' and u.active and u.availability = 'available' and ${language} = any(u.languages)
    order by open asc, u.last_assigned_at asc nulls first, u.name`;
  const pick = rows.find((r) => r.open <= MAX_OPEN);
  if (pick) {
    await sql`update users set last_assigned_at = now() where id = ${pick.id}`;
    return { ownerId: pick.id, teamId: pick.team_id, ownerName: pick.name, reason: `Speaks ${language}, ${pick.open} open students` };
  }
  // Wait for a lead: the team of anyone who speaks the language, else the first team.
  const [team] = await sql<{ team_id: string }[]>`
    select team_id from users where role = 'counsellor' and active and ${language} = any(languages) and team_id is not null
    union all select id from teams order by 1 limit 1`;
  return { ownerId: null, teamId: team?.team_id ?? null, ownerName: null, reason: null };
}

const HINGLISH = /\b(hai|hain|kya|kab|kaise|mujhe|aap|nahi|kitni|kitna|chahiye|bhi|karna|kariye|batao|bataiye|milega|milegi|theek|haan|ji)\b/i;

export function detectLanguage(text: string | undefined): string {
  if (!text) return "English";
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (HINGLISH.test(text)) return "Hindi";
  return "English";
}
