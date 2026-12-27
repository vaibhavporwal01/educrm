import { withOffice } from "@/lib/gate";
import { loadWorkload, OPEN_MAX, suggestCounsellor, teamFilter } from "@/lib/team";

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

  const workload = await loadWorkload(sql, teamId);
  const now = Date.now();

  const alerts = await sql<{ id: string; kind: string; severity: string; detail: string; created_at: Date }[]>`
    select id, kind, severity, detail, created_at from alerts
    where created_at > now() - interval '7 days' and (${teamId}::uuid is null or team_id = ${teamId})
    order by created_at desc limit 20`;

  return {
    body: {
      team, teams: user.role === "manager" ? teams : [],
      unassigned,
      workload,
      alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, detail: a.detail, at: a.created_at })),
      serverTime: now,
    },
    log: { action: "load_team", detail: { count: unassigned.length, team: team?.name ?? "all" } },
  };
}, { roles: ["lead", "manager"] });
