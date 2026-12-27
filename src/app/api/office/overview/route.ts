import { withOffice, Refusal } from "@/lib/gate";
import { ipInCidr } from "@/lib/net";
import { OverviewQuery, PERIODS } from "@/lib/overview";
import { loadWorkload } from "@/lib/team";

export const runtime = "nodejs";

/** Manager overview: funnel, sources, counsellors, alerts, devices and networks. Totals and staff names only. */
export const GET = withOffice(async (ctx) => {
  const { sql, url } = ctx;
  const p = OverviewQuery.safeParse(Object.fromEntries(url.searchParams));
  if (!p.success) throw new Refusal("bad_request", { action: "load_overview", detail: { reason: "bad_query" } });
  const days = PERIODS[p.data.period];
  const since = new Date(Date.now() - days * 86400000);

  const stages = await sql<{ stage: string; n: number }[]>`
    select stage, count(*)::int n from students where created_at >= ${since} group by stage`;
  const sources = await sql<{ source: string; enquiries: number; applied: number; enrolled: number }[]>`
    select source, count(*)::int enquiries,
      count(*) filter (where stage in ('applied', 'enrolled'))::int applied,
      count(*) filter (where stage = 'enrolled')::int enrolled
    from students where created_at >= ${since} group by source order by enquiries desc, source`;
  const counsellors = await loadWorkload(sql, null, since);
  const alerts = await sql<{ id: string; kind: string; severity: string; detail: string; created_at: Date }[]>`
    select id, kind, severity, detail, created_at from alerts where created_at > now() - interval '7 days' order by created_at desc limit 20`;
  const networks = await sql<{ id: string; label: string; cidr: string; expires_at: Date | null; active: boolean }[]>`
    select id, label, cidr, expires_at, active from office_networks
    where active and (expires_at is null or expires_at > now()) order by created_at`;
  const devices = await sql<{ id: string; label: string; status: string; by: string; last_seen_at: Date | null; created_at: Date; ip: string | null }[]>`
    select d.id, d.label, d.status, u.name as by, d.last_seen_at, d.created_at,
      (select a.ip from access_log a where a.device_id = d.id order by a.id desc limit 1) as ip
    from devices d join users u on u.id = d.registered_by
    order by (d.status = 'pending') desc, (d.status = 'active') desc, d.last_seen_at desc nulls last
    limit 25`;
  const [{ n: deviceTotal }] = await sql<{ n: number }[]>`select count(*)::int n from devices`;

  return {
    body: {
      period: days,
      funnel: ["new", "contacted", "counselling", "applied", "enrolled", "lost"].map((s) => ({ stage: s, count: stages.find((x) => x.stage === s)?.n ?? 0 })),
      sources,
      counsellors: counsellors.map((c) => ({ id: c.id, name: c.name, team: c.team, open: c.open, late: c.late, enrolled: c.enrolled, usualFirstReply: c.usualFirstReply, availability: c.availability })),
      alerts: alerts.map((a) => ({ id: a.id, kind: a.kind, severity: a.severity, detail: a.detail, at: a.created_at })),
      devices: devices.map((d) => ({
        id: d.id, label: d.label, status: d.status, registeredBy: d.by, lastUsed: d.last_seen_at, createdAt: d.created_at,
        network: d.ip ? networks.find((n) => ipInCidr(d.ip!, n.cidr))?.label ?? "Outside the office" : null,
        current: d.id === ctx.device.id,
      })),
      deviceTotal,
      networks: networks.map((n) => ({ id: n.id, label: n.label, cidr: n.cidr, expiresAt: n.expires_at, current: n.id === ctx.network.id })),
      serverTime: Date.now(),
    },
    log: { action: "load_overview", detail: { period: days } },
  };
}, { roles: ["manager"] });
