// Pipeline, team, overview, register and analytics routes against the seeded database. Skipped without a database.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { b64url, ECDSA, ECDSA_SIGN, signedText } from "@/lib/sig";

const hasDb = !!process.env.DATABASE_URL && !!process.env.DEMO_PASSWORD;
const BASE = "http://localhost:3000";

process.env.REVIEWER_MODE = "true";
process.env.REVIEWER_CODE ||= "test-reviewer-code";

type Agent = { cookie: string; deviceId: string; key: CryptoKey; userId: string };

// Only route files that exist are picked up, keyed by their path under /api/office.
const MODS = Object.fromEntries(Object.entries(import.meta.glob("../src/app/api/office/**/route.ts"))
  .map(([k, v]) => [k.replace("../src/app/api/office/", "").replace("/route.ts", ""), v as () => Promise<Record<string, unknown>>]));

function req(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
  return new NextRequest(BASE + path, { method: init.method ?? "GET", headers: { "x-forwarded-for": "127.0.0.1", ...(init.headers ?? {}) }, body: init.body });
}

async function sigHeaders(key: CryptoKey, deviceId: string, method: string, path: string, body = "") {
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const ts = String(Date.now());
  const sig = b64url(await crypto.subtle.sign(ECDSA_SIGN, key, new TextEncoder().encode(await signedText(method, path, ts, nonce, body))));
  return { "x-device": deviceId, "x-ts": ts, "x-nonce": nonce, "x-sig": sig };
}

async function call(a: Agent, path: string, opts: { method?: string; body?: unknown } = {}) {
  const method = opts.method ?? "GET";
  const body = opts.body === undefined ? "" : JSON.stringify(opts.body);
  const headers: Record<string, string> = { cookie: a.cookie, ...(body ? { "content-type": "application/json" } : {}), ...(await sigHeaders(a.key, a.deviceId, method, path, body)) };
  const name = path.split("?")[0].replace("/api/office/", "");
  const mod = await MODS[name]();
  const handler = mod[method] as (r: NextRequest, c: { params: Promise<unknown> }) => Promise<Response>;
  const res = await handler(req(path, { method, headers, body: body || undefined }), { params: Promise.resolve({}) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, any> };
}

async function login(email: string): Promise<Agent> {
  const { POST } = await import("@/app/api/auth/login/route");
  const res = await POST(req("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: process.env.DEMO_PASSWORD }) }));
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const pair = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const reg = await import("@/app/api/auth/device/register/route");
  const body = JSON.stringify({ label: "Leads test desk", code: process.env.REVIEWER_CODE, publicKeyJwk: jwk });
  const h = await sigHeaders(pair.privateKey, "new", "POST", "/api/auth/device/register", body);
  const r = await reg.POST(req("/api/auth/device/register", { method: "POST", headers: { cookie, "content-type": "application/json", ...h }, body }));
  const data = await r.json();
  expect(r.status, JSON.stringify(data)).toBe(200);
  return { cookie, deviceId: data.device.id, key: pair.privateKey, userId: "" };
}

const PHONE_RE = /(?<![0-9])0{5}[0-9]{5}(?![0-9])|\+91|@example\.com/;

describe.skipIf(!hasDb)("leads screens against the database", () => {
  let sql: postgres.Sql;
  let priya: Agent, rahul: Agent, arjun: Agent, kavita: Agent, sunil: Agent;
  let ids: Record<string, string>;
  const touched: string[] = [];

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 2, onnotice: () => {} });
    // Every test signs in from 127.0.0.1. Reset the per-network sign-in counter so this suite doesn't use up the next one's budget.
    await sql`delete from rate_events where key like 'login-ip:%'`;
    [priya, rahul, arjun, kavita, sunil] = await Promise.all(["priya", "rahul", "arjun", "kavita", "sunil"].map((n) => login(`${n}@example.com`)));
    const users = await sql<{ id: string; email: string }[]>`select id, email from users`;
    ids = Object.fromEntries(users.map((u) => [u.email.split("@")[0], u.id]));
    for (const [a, n] of [[priya, "priya"], [rahul, "rahul"], [arjun, "arjun"], [kavita, "kavita"], [sunil, "sunil"]] as const) a.userId = ids[n];
  });


  describe("pipeline", () => {
    it("a counsellor sees only their own students, at most 25 per column, no contacts", async () => {
      for (const stage of ["new", "contacted", "counselling", "applied", "enrolled"]) {
        const r = await call(priya, `/api/office/pipeline?stage=${stage}`);
        expect(r.status).toBe(200);
        expect(r.json.cards.length).toBeLessThanOrEqual(25);
        expect(r.text).not.toMatch(PHONE_RE);
        const cardIds = r.json.cards.map((c: { id: string }) => c.id);
        if (cardIds.length) {
          const owners = await sql`select distinct owner_id from students where id = any(${cardIds})`;
          expect(owners.map((o) => o.owner_id)).toEqual([ids.priya]);
        }
        const [{ n }] = await sql`select count(*)::int n from students where owner_id = ${ids.priya} and stage = ${stage}`;
        expect(r.json.total).toBe(n);
      }
    });

    it("refuses an unknown stage", async () => {
      expect((await call(priya, "/api/office/pipeline?stage=lost")).status).toBe(400);
    });

    it("moving another counsellor's student is 404, and nothing changes", async () => {
      const [s] = await sql`select id, stage from students where owner_id = ${ids.rahul} and stage = 'contacted' limit 1`;
      const r = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: s.id, to: "counselling" } });
      expect(r.status).toBe(404);
      const [after] = await sql`select stage from students where id = ${s.id}`;
      expect(after.stage).toBe("contacted");
      expect((await call(priya, `/api/office/pipeline/history?student=${s.id}`)).status).toBe(404);
    });

    it("lost needs a reason; a move is kept in history and the register", async () => {
      const [s] = await sql`select id, stage from students where owner_id = ${ids.priya} and stage = 'contacted' and not is_demo_persona limit 1`;
      touched.push(s.id);
      const noReason = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: s.id, to: "lost" } });
      expect(noReason.status).toBe(400);
      const bad = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: s.id, to: "lost", reason: "Too far" } });
      expect(bad.status).toBe(400);
      const ok = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: s.id, to: "lost", reason: "Location" } });
      expect(ok.status).toBe(200);
      expect(ok.json.entry).toBeGreaterThan(0);
      const [row] = await sql`select stage, lost_reason from students where id = ${s.id}`;
      expect(row).toMatchObject({ stage: "lost", lost_reason: "Location" });
      const h = await call(priya, `/api/office/pipeline/history?student=${s.id}`);
      expect(h.status).toBe(200);
      expect(h.json.stages[0]).toMatchObject({ from: "contacted", to: "lost", reason: "Location" });
      const back = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: s.id, to: "contacted" } });
      expect(back.status).toBe(200);
      const [again] = await sql`select stage, lost_reason from students where id = ${s.id}`;
      expect(again).toMatchObject({ stage: "contacted", lost_reason: null });
    });

    it("a lead can move a student in their team but not in the other team", async () => {
      const [mine] = await sql`select id, stage from students where team_id = (select team_id from users where id = ${ids.arjun}) and stage = 'counselling' and not is_demo_persona limit 1`;
      const [other] = await sql`select id from students where team_id = (select team_id from users where id = ${ids.kavita}) and stage = 'counselling' limit 1`;
      expect((await call(arjun, "/api/office/pipeline/move", { method: "POST", body: { studentId: other.id, to: "applied" } })).status).toBe(404);
      expect((await call(arjun, "/api/office/pipeline/move", { method: "POST", body: { studentId: mine.id, to: "applied" } })).status).toBe(200);
      expect((await call(arjun, "/api/office/pipeline/move", { method: "POST", body: { studentId: mine.id, to: "counselling" } })).status).toBe(200);
    });
  });

  describe("team", () => {
    it("counsellors can't open the team page or assign", async () => {
      expect((await call(priya, "/api/office/team")).status).toBe(403);
      const [s] = await sql`select id from students where owner_id = ${ids.priya} limit 1`;
      expect((await call(priya, "/api/office/team/reassign", { method: "POST", body: { studentId: s.id, counsellorId: ids.rahul, reason: "testing" } })).status).toBe(403);
      expect((await call(priya, "/api/office/team/availability", { method: "POST", body: { userId: ids.rahul, availability: "on_leave" } })).status).toBe(403);
    });

    it("a lead sees only their own team, with no contacts", async () => {
      const r = await call(arjun, "/api/office/team?team=" + (await sql`select team_id from users where id = ${ids.kavita}`)[0].team_id);
      expect(r.status).toBe(200);
      const [{ team_id }] = await sql`select team_id from users where id = ${ids.arjun}`;
      expect(r.json.team.id).toBe(team_id);
      const names = (await sql`select name from users where role = 'counsellor' and team_id = ${team_id} and active order by name`).map((u) => u.name);
      expect(r.json.workload.map((p: { name: string }) => p.name)).toEqual(names);
      expect(r.text).not.toMatch(PHONE_RE);
    });

    it("assigns a waiting student using the language rule, and refuses the other team's counsellor", async () => {
      const [{ team_id }] = await sql`select team_id from users where id = ${ids.arjun}`;
      const [s] = await sql`insert into students (name, course, language, source, stage, team_id, consent_status)
        values ('Test Waiting Student', 'BCA', 'Marathi', 'WhatsApp', 'new', ${team_id}, 'given') returning id`;
      touched.push(s.id);
      const r = await call(arjun, "/api/office/team");
      const row = r.json.unassigned.find((w: { id: string }) => w.id === s.id);
      expect(row.suggestion.name).toBe("Nisha Rao");
      expect(row.suggestion.reason).toMatch(/^Speaks Marathi, \d+ open students$/);
      expect((await call(arjun, "/api/office/team/assign", { method: "POST", body: { studentId: s.id, counsellorId: ids.imran } })).status).toBe(404);
      const ok = await call(arjun, "/api/office/team/assign", { method: "POST", body: { studentId: s.id, counsellorId: ids.nisha } });
      expect(ok.status).toBe(200);
      const [after] = await sql`select owner_id, assigned_reason from students where id = ${s.id}`;
      expect(after.owner_id).toBe(ids.nisha);
      expect((await call(arjun, "/api/office/team/assign", { method: "POST", body: { studentId: s.id, counsellorId: ids.rahul } })).status).toBe(400);
    });

    it("reassign needs a reason, moves open follow-ups and keeps the old owner in history", async () => {
      const [s] = await sql`select s.id from students s where owner_id = ${ids.rahul} and stage = 'counselling' and not is_demo_persona limit 1`;
      await sql`insert into follow_ups (student_id, owner_id, due_at, what, channel) values (${s.id}, ${ids.rahul}, now() + interval '1 day', 'Test follow-up', 'call')`;
      expect((await call(arjun, "/api/office/team/reassign", { method: "POST", body: { studentId: s.id, counsellorId: ids.nisha, reason: "" } })).status).toBe(400);
      const r = await call(arjun, "/api/office/team/reassign", { method: "POST", body: { studentId: s.id, counsellorId: ids.nisha, reason: "Rahul is on leave" } });
      expect(r.status).toBe(200);
      expect(r.json.followUpsMoved).toBeGreaterThanOrEqual(1);
      const open = await sql`select owner_id from follow_ups where student_id = ${s.id} and done_at is null`;
      expect(open.every((f) => f.owner_id === ids.nisha)).toBe(true);
      const [h] = await sql`select from_user, to_user, reason from assignment_history where student_id = ${s.id} order by at desc limit 1`;
      expect(h).toMatchObject({ from_user: ids.rahul, to_user: ids.nisha, reason: "Rahul is on leave" });
      // Put it back so the seed story stays the same.
      expect((await call(arjun, "/api/office/team/reassign", { method: "POST", body: { studentId: s.id, counsellorId: ids.rahul, reason: "Back from leave" } })).status).toBe(200);
      await sql`delete from follow_ups where student_id = ${s.id} and what = 'Test follow-up'`;
    });

    it("nobody on leave gets students", async () => {
      expect((await call(arjun, "/api/office/team/availability", { method: "POST", body: { userId: ids.nisha, availability: "on_leave" } })).status).toBe(200);
      try {
        const [s] = await sql`select id from students where owner_id = ${ids.rahul} and stage = 'contacted' limit 1`;
        const r = await call(arjun, "/api/office/team/reassign", { method: "POST", body: { studentId: s.id, counsellorId: ids.nisha, reason: "Testing leave" } });
        expect(r.status).toBe(400);
        expect(r.json.message).toMatch(/on leave/);
        expect((await call(arjun, "/api/office/team/availability", { method: "POST", body: { userId: ids.imran, availability: "on_break" } })).status).toBe(404);
      } finally {
        await sql`update users set availability = 'available' where id = ${ids.nisha}`;
      }
    });
  });

  describe("overview", () => {
    it("only managers can open it or change devices and networks", async () => {
      expect((await call(arjun, "/api/office/overview")).status).toBe(403);
      expect((await call(priya, "/api/office/overview")).status).toBe(403);
      expect((await call(arjun, "/api/office/devices", { method: "POST", body: { deviceId: priya.deviceId, action: "revoke" } })).status).toBe(403);
      const [net] = await sql`select id from office_networks limit 1`;
      expect((await call(arjun, "/api/office/networks", { method: "POST", body: { networkId: net.id, active: false } })).status).toBe(403);
    });

    it("shows funnel and source counts that match the database, with no contacts", async () => {
      const r = await call(sunil, "/api/office/overview?period=90");
      expect(r.status).toBe(200);
      expect(r.text).not.toMatch(PHONE_RE);
      const [{ n }] = await sql`select count(*)::int n from students where created_at >= now() - interval '90 days'`;
      const funnelTotal = r.json.funnel.reduce((a: number, f: { count: number }) => a + f.count, 0);
      expect(Math.abs(funnelTotal - n)).toBeLessThanOrEqual(1);
      const [{ w }] = await sql`select count(*)::int w from students where source = 'Walk-in' and created_at >= now() - interval '90 days'`;
      expect(Math.abs(r.json.sources.find((s: { source: string }) => s.source === "Walk-in").enquiries - w)).toBeLessThanOrEqual(1);
      expect(r.json.counsellors.length).toBe(6);
      expect((await call(sunil, "/api/office/overview?period=7")).status).toBe(400);
    });

    it("a manager revokes a device, which is then refused on its next request", async () => {
      const victim = await login("rahul@example.com");
      expect((await call(victim, "/api/office/pipeline?stage=new")).status).toBe(200);
      expect((await call(sunil, "/api/office/devices", { method: "POST", body: { deviceId: sunil.deviceId, action: "revoke" } })).status).toBe(400);
      const r = await call(sunil, "/api/office/devices", { method: "POST", body: { deviceId: victim.deviceId, action: "revoke" } });
      expect(r.status).toBe(200);
      const after = await call(victim, "/api/office/pipeline?stage=new");
      expect(after.status).toBe(401);
      expect(after.json.error).toBe("device_revoked");
    });

    it("won't switch off the network the manager is on", async () => {
      const r = await call(sunil, "/api/office/overview");
      const current = r.json.networks.find((n: { current: boolean }) => n.current);
      expect((await call(sunil, "/api/office/networks", { method: "POST", body: { networkId: current.id, active: false } })).status).toBe(400);
    });
  });

  describe("access register", () => {
    it("a counsellor reads only their own entries; another counsellor's student shows as not on their list", async () => {
      const [other] = await sql`select id, name from students where owner_id = ${ids.rahul} limit 1`;
      const refused = await call(priya, "/api/office/pipeline/move", { method: "POST", body: { studentId: other.id, to: "applied" } });
      expect(refused.status).toBe(404);
      const r = await call(priya, "/api/office/register?result=denied");
      expect(r.status).toBe(200);
      expect(r.json.rows.length).toBeLessThanOrEqual(25);
      expect(r.json.rows.every((x: { person: string }) => x.person === "Priya Nair")).toBe(true);
      const row = r.json.rows.find((x: { id: number }) => x.id === refused.json.entry);
      expect(row).toMatchObject({ outcome: "denied", student: "Not on your list", action: "change_stage" });
      expect(r.text).not.toContain(other.name);
      expect(r.text).not.toContain("127.0.0.1");
      expect(r.text).not.toMatch(PHONE_RE);
    });

    it("a lead can't read the other team's entries, even by asking for that person", async () => {
      const r = await call(arjun, `/api/office/register?person=${ids.kavya}`);
      expect(r.status).toBe(200);
      expect(r.json.total).toBe(0);
      const own = await call(arjun, `/api/office/register?person=${ids.priya}`);
      expect(own.json.total).toBeGreaterThan(0);
    });

    it("finds an entry by number and refuses unknown filters", async () => {
      const [{ id }] = await sql`select max(id)::int id from access_log where actor_id = ${ids.sunil}`;
      const r = await call(sunil, `/api/office/register?q=${id}`);
      expect(r.json.rows.map((x: { id: number }) => x.id)).toEqual([id]);
      expect((await call(sunil, "/api/office/register?action=drop_table")).status).toBe(400);
    });

    it("Check the register says the chain is intact", async () => {
      const r = await call(priya, "/api/office/register/verify", { method: "POST" });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ ok: true, firstBadId: null });
      expect(r.json.checked).toBeGreaterThan(10);
    });
  });

  describe("analytics", () => {
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    it("counsellors can't open it", async () => {
      expect((await call(priya, "/api/office/analytics")).status).toBe(403);
    });

    it("one filter matches hand-counted seed rows", async () => {
      const r = await call(sunil, "/api/office/analytics?period=all&source=Walk-in");
      expect(r.status).toBe(200);
      const [{ n }] = await sql`select count(*)::int n from students where source = 'Walk-in'`;
      expect(r.json.total).toBe(n);
      expect(r.json.funnel[0].count).toBe(n);
      const [{ e }] = await sql`select count(*)::int e from students s where source = 'Walk-in' and (stage = 'enrolled' or exists (select 1 from stage_history h where h.student_id = s.id and h.to_stage = 'enrolled'))`;
      expect(r.json.funnel[4].count).toBe(e < 5 ? null : e);
      const [{ l }] = await sql`select count(*)::int l from students where source = 'Walk-in' and stage = 'lost'`;
      expect(r.json.lostTotal).toBe(l < 5 ? null : l);
    });

    it("returns totals only: no student names, ids or contacts", async () => {
      const r = await call(sunil, "/api/office/analytics?period=all&group=city");
      expect(r.text).not.toMatch(UUID);
      expect(r.text).not.toMatch(PHONE_RE);
      const names = await sql`select name from students`;
      for (const { name } of names) expect(r.text.includes(`"${name}"`), name).toBe(false);
    });

    it("hides groups under 5 and won't compare groups under 20", async () => {
      const r = await call(sunil, "/api/office/analytics?period=all&group=city&course=BCA");
      const facts = await sql`select coalesce(city, 'Not given') city, count(*)::int n from students where course = 'BCA' group by 1`;
      const small = facts.filter((f) => f.n < 5).map((f) => f.city);
      const labels = r.json.compare.map((c: { label: string | null }) => c.label);
      for (const c of small) expect(labels).not.toContain(c);
      for (const row of r.json.compare) {
        if (row.n !== null && row.n < 20) expect(row.value).toBeNull();
        if (row.hidden) expect(row.n).toBeNull();
      }
      expect(r.json.findings.length).toBeLessThanOrEqual(3);
    });

    it("a lead only ever gets their own team, whatever team they ask for", async () => {
      const [{ other }] = await sql`select t.name as other from users u join teams t on t.id = u.team_id where u.id = ${ids.kavita}`;
      const r = await call(arjun, `/api/office/analytics?period=all&team=${encodeURIComponent(other)}`);
      const [{ n }] = await sql`select count(*)::int n from students where team_id = (select team_id from users where id = ${ids.arjun})`;
      expect(r.json.total).toBe(n);
      expect((await call(arjun, "/api/office/analytics?group=name")).status).toBe(400);
    });
  });

  afterAll(async () => {
    const extra = await sql`select id from students where name like 'Test %' and id = any(${touched})`;
    if (extra.length) await sql`delete from students where id = any(${extra.map((e) => e.id)})`;
    await sql`delete from rate_events where key like 'login-ip:%'`;
    await sql.end();
  });
});
