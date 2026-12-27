import "server-only";
import type postgres from "postgres";
import type { OfficeCtx } from "./gate";
import { Refusal } from "./gate";
import { UUID_RE } from "./scope";
import { env } from "./env";
import { replyDueAt } from "./time";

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

export type WorkloadRow = {
  id: string; name: string; languages: string[]; availability: string; team: string | null;
  open: number; late: number; followUpsToday: number; usualFirstReply: number | null; enrolled: number;
};

/** Workload per active counsellor. Usual first reply is the median over the last 30 days, walk-ins left out. */
export async function loadWorkload(sql: postgres.Sql, teamId: string | null, enrolledSince?: Date): Promise<WorkloadRow[]> {
  const since = enrolledSince ?? new Date(0);
  const people = await sql<{
    id: string; name: string; languages: string[]; availability: string; team: string | null;
    open: number; enrolled: number; follow_ups_today: number; usual_reply: number | null;
  }[]>`
    select u.id, u.name, u.languages, u.availability, t.name as team,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage not in ('enrolled', 'lost')) as open,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage = 'enrolled' and s.created_at >= ${since}) as enrolled,
      (select count(*)::int from follow_ups f where f.owner_id = u.id and f.done_at is null
        and f.due_at < (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '1 day') at time zone 'Asia/Kolkata') as follow_ups_today,
      (select round(percentile_cont(0.5) within group (order by extract(epoch from r.first_out - s.created_at) / 60))::int
        from students s
        cross join lateral (select min(i.created_at) as first_out from interactions i
          where i.student_id = s.id and i.direction = 'out' and i.channel <> 'note') r
        where s.owner_id = u.id and s.source <> 'Walk-in' and r.first_out is not null and s.created_at > now() - interval '30 days') as usual_reply
    from users u left join teams t on t.id = u.team_id
    where u.role = 'counsellor' and u.active and (${teamId}::uuid is null or u.team_id = ${teamId})
    order by u.name`;
  const waits = await sql<{ owner_id: string; waiting_since: Date }[]>`
    select owner_id, waiting_since from students
    where waiting_since is not null and owner_id = any(${people.map((p) => p.id)}) and stage not in ('enrolled', 'lost')`;
  const now = Date.now();
  const always = env.reviewerMode();
  const late = new Map<string, number>();
  for (const w of waits) if (replyDueAt(w.waiting_since, always).getTime() < now) late.set(w.owner_id, (late.get(w.owner_id) ?? 0) + 1);
  return people.map((p) => ({
    id: p.id, name: p.name, languages: p.languages, availability: p.availability, team: p.team,
    open: p.open, late: late.get(p.id) ?? 0, followUpsToday: p.follow_ups_today, usualFirstReply: p.usual_reply, enrolled: p.enrolled,
  }));
}
