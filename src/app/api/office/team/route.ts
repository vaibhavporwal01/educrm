import { withOffice } from "@/lib/gate";
import { env } from "@/lib/env";
import { replyDueAt } from "@/lib/time";
import { OPEN_MAX, suggestCounsellor, teamFilter } from "@/lib/team";

export const runtime = "nodejs";

/** Team page for leads (own team) and managers (any team): unassigned students, workload, alerts. No contacts. */
export const GET = withOffice(async (ctx) => {
  const { sql, user, url } = ctx;
  const teamId = teamFilter(user, url.searchParams.get("team"));
  const teams = await sql<{ id: string; name: string }[]>`select id, name from teams order by name`;
  const team = teamId ? teams.find((t) => t.id === teamId) ?? null : null;

  const waiting = await sql<{ id: string; name: string; course: string; language: string; source: string; since: Date; team_id: string | null }[]>`
    select s.id, s.name, s.course, s.language, s.source, coalesce(s.waiting_since, s.created_at) as since, s.team_id
    from students s
    where s.owner_id is null and s.stage not in ('enrolled', 'lost') and (${teamId}::uuid is null or s.team_id = ${teamId})
    order by since asc limit ${OPEN_MAX}`;
  const unassigned = [];
  for (const w of waiting) {
    const suggestion = await suggestCounsellor(sql, w.team_id ?? teamId, w.language);
    unassigned.push({ id: w.id, name: w.name, course: w.course, language: w.language, source: w.source, waitingSince: w.since, suggestion });
  }

  const people = await sql<{
    id: string; name: string; languages: string[]; availability: string; team: string | null;
    open: number; enrolled: number; follow_ups_today: number; usual_reply: number | null;
  }[]>`
    select u.id, u.name, u.languages, u.availability, t.name as team,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage not in ('enrolled', 'lost')) as open,
      (select count(*)::int from students s where s.owner_id = u.id and s.stage = 'enrolled') as enrolled,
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

  const alerts = await sql<{ id: string; kind: string; severity: string; detail: string; created_at: Date }[]>`
    select id, kind, severity, detail, created_at from alerts
    where created_at > now() - interval '7 days' and (${teamId}::uuid is null or team_id = ${teamId})
    order by created_at desc limit 20`;

  return {
    body: {
      team, teams: user.role === "manager" ? teams : [],
      unassigned,
      workload: people.map((p) => ({
        id: p.id, name: p.name, languages: p.languages, availability: p.availability, team: p.team,
        open: p.open, late: late.get(p.id) ?? 0, followUpsToday: p.follow_ups_today, usualFirstReply: p.usual_reply, enrolled: p.enrolled,
      })),
      alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, detail: a.detail, at: a.created_at })),
      serverTime: now,
    },
    log: { action: "load_team", detail: { count: unassigned.length, team: team?.name ?? "all" } },
  };
}, { roles: ["lead", "manager"] });
