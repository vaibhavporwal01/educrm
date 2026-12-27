// Runs the real route handlers against the database in DATABASE_URL (seeded). Skipped when there is no database.
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { b64url, ECDSA, ECDSA_SIGN, signedText } from "@/lib/sig";
import { decryptContactForGateway } from "@/lib/contacts";

const hasDb = !!process.env.DATABASE_URL && !!process.env.DEMO_PASSWORD;
const BASE = "http://localhost:3000";
const OFFICE_IP = "127.0.0.1";

process.env.REVIEWER_MODE = "true";
process.env.REVIEWER_CODE ||= "test-reviewer-code";

type Agent = { cookie: string; deviceId: string; key: CryptoKey; jwk: JsonWebKey };

function req(path: string, init: { method?: string; headers?: Record<string, string>; body?: string; ip?: string } = {}) {
  return new NextRequest(BASE + path, {
    method: init.method ?? "GET",
    headers: { "x-forwarded-for": init.ip ?? OFFICE_IP, ...(init.headers ?? {}) },
    body: init.body,
  });
}

async function sigHeaders(key: CryptoKey, deviceId: string, method: string, path: string, body = "", ts = Date.now()) {
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const text = await signedText(method, path, String(ts), nonce, body);
  const sig = b64url(await crypto.subtle.sign(ECDSA_SIGN, key, new TextEncoder().encode(text)));
  return { "x-device": deviceId, "x-ts": String(ts), "x-nonce": nonce, "x-sig": sig };
}

async function route(path: string) {
  // Map a URL path to its route module and params.
  const cm = path.match(/^\/api\/office\/calls\/([^/?]+)/);
  if (cm) return { mod: await import("@/app/api/office/calls/[id]/route"), params: { id: cm[1] } };
  const fm = path.match(/^\/api\/office\/follow-ups\/([^/?]+)/);
  if (fm) return { mod: await import("@/app/api/office/follow-ups/[id]/route"), params: { id: fm[1] } };
  const sub = path.match(/^\/api\/office\/students\/([^/?]+)\/(follow-ups|note|interest|documents)/);
  if (sub) {
    const subs: Record<string, () => Promise<Record<string, unknown>>> = {
      "follow-ups": () => import("@/app/api/office/students/[id]/follow-ups/route"),
      note: () => import("@/app/api/office/students/[id]/note/route"),
      interest: () => import("@/app/api/office/students/[id]/interest/route"),
      documents: () => import("@/app/api/office/students/[id]/documents/route"),
    };
    return { mod: await subs[sub[2]](), params: { id: sub[1] } };
  }
  const m = path.match(/^\/api\/office\/students\/([^/?]+)/);
  if (m) return { mod: await import("@/app/api/office/students/[id]/route"), params: { id: m[1] } };
  const name = path.split("?")[0].replace("/api/office/", "");
  const mods: Record<string, () => Promise<Record<string, unknown>>> = {
    queue: () => import("@/app/api/office/queue/route"),
    students: () => import("@/app/api/office/students/route"),
    meta: () => import("@/app/api/office/meta/route"),
    presence: () => import("@/app/api/office/presence/route"),
    devices: () => import("@/app/api/office/devices/route"),
    networks: () => import("@/app/api/office/networks/route"),
    "follow-ups": () => import("@/app/api/office/follow-ups/route"),
  };
  return { mod: await mods[name](), params: {} };
}

async function call(a: Agent | null, path: string, opts: { method?: string; body?: unknown; ip?: string; headers?: Record<string, string>; sign?: boolean } = {}) {
  const method = opts.method ?? "GET";
  const body = opts.body === undefined ? "" : JSON.stringify(opts.body);
  const headers: Record<string, string> = { ...(a ? { cookie: a.cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) };
  if (a && opts.sign !== false) Object.assign(headers, await sigHeaders(a.key, a.deviceId, method, path, body));
  Object.assign(headers, opts.headers ?? {});
  const { mod, params } = await route(path);
  const handler = (mod as Record<string, unknown>)[method] as (r: NextRequest, c: { params: Promise<unknown> }) => Promise<Response>;
  const res = await handler(req(path, { method, headers, body: body || undefined, ip: opts.ip }), { params: Promise.resolve(params) });
  const text = await res.text();
  return { status: res.status, text, json: JSON.parse(text) as Record<string, any>, headers: res.headers };
}

async function login(email: string, ip = OFFICE_IP): Promise<Agent> {
  const { POST } = await import("@/app/api/auth/login/route");
  const res = await POST(req("/api/auth/login", { method: "POST", ip, headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: process.env.DEMO_PASSWORD }) }));
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const pair = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const reg = await import("@/app/api/auth/device/register/route");
  const body = JSON.stringify({ label: "Test desk", code: process.env.REVIEWER_CODE, publicKeyJwk: jwk });
  const h = await sigHeaders(pair.privateKey, "new", "POST", "/api/auth/device/register", body);
  const r = await reg.POST(req("/api/auth/device/register", { method: "POST", ip, headers: { cookie, "content-type": "application/json", ...h }, body }));
  const data = await r.json();
  expect(r.status, JSON.stringify(data)).toBe(200);
  return { cookie, deviceId: data.device.id, key: pair.privateKey, jwk };
}

describe.skipIf(!hasDb)("office gate against the database", () => {
  let priya: Agent;
  let sunil: Agent;
  let sql: postgres.Sql;
  let aaravId: string;
  let otherStudent: string;

  beforeAll(async () => {
    sql = postgres(process.env.DATABASE_URL!, { prepare: false, max: 1 });
    priya = await login("priya@example.com");
    sunil = await login("sunil@example.com");
    aaravId = (await sql<{ id: string }[]>`select id from students where name = 'Aarav Sethi'`)[0].id;
    otherStudent = (await sql<{ id: string }[]>`select s.id from students s join users u on u.id = s.owner_id where u.email = 'imran@example.com' limit 1`)[0].id;
  });

  it("opens the desk with a signed request from the office", async () => {
    const r = await call(priya, "/api/office/presence");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.json.network).toBe("Local development");
  });

  it("refuses a stolen cookie with no device key: 401 no_device_proof with a register entry", async () => {
    const r = await call(priya, "/api/office/queue", { sign: false });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("no_device_proof");
    expect(r.json.entry).toBeGreaterThan(0);
  });

  it("refuses no session at all", async () => {
    const r = await call(null, "/api/office/queue");
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("not_signed_in");
  });

  it("refuses a replayed request: 401 replayed", async () => {
    const path = `/api/office/students/${aaravId}`;
    const h = await sigHeaders(priya.key, priya.deviceId, "GET", path);
    const first = await call(priya, path, { sign: false, headers: h });
    expect(first.status).toBe(200);
    const again = await call(priya, path, { sign: false, headers: h });
    expect(again.status).toBe(401);
    expect(again.json.error).toBe("replayed");
  });

  it("refuses another device's key: 401 bad_signature", async () => {
    const other = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
    const h = await sigHeaders(other.privateKey, priya.deviceId, "GET", "/api/office/queue");
    const r = await call(priya, "/api/office/queue", { sign: false, headers: h });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("bad_signature");
  });

  it("refuses a signed request changed to another student: 401 bad_signature", async () => {
    const h = await sigHeaders(priya.key, priya.deviceId, "GET", `/api/office/students/${aaravId}`);
    const r = await call(priya, `/api/office/students/${otherStudent}`, { sign: false, headers: h });
    expect(r.status).toBe(401);
    expect(r.json.error).toBe("bad_signature");
  });

  it("refuses an old timestamp", async () => {
    const h = await sigHeaders(priya.key, priya.deviceId, "GET", "/api/office/queue", "", Date.now() - 5 * 60000);
    const r = await call(priya, "/api/office/queue", { sign: false, headers: h });
    expect(r.json.error).toBe("stale_request");
  });

  it("refuses another counsellor's student with 404, not 403", async () => {
    const r = await call(priya, `/api/office/students/${otherStudent}`);
    expect(r.status).toBe(404);
    expect(r.json.entry).toBeGreaterThan(0);
  });

  it("refuses a 5,000 row list with 400", async () => {
    const r = await call(priya, "/api/office/students?limit=5000");
    expect(r.status).toBe(400);
  });

  it("refuses an IPv4 address outside the office: 403 outside_office", async () => {
    const r = await call(priya, "/api/office/queue", { ip: "203.0.113.7" });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("outside_office");
  });

  it("checks IPv6 callers against office networks by /64", async () => {
    const outside = await call(priya, "/api/office/queue", { ip: "2001:db8:1:2::99" });
    expect(outside.json.error).toBe("outside_office");
    await sql`insert into office_networks (label, cidr, expires_at) values ('Test v6', '2001:db8:1:2::/64', now() + interval '2 minutes')`;
    try {
      const inside = await call(priya, "/api/office/queue", { ip: "2001:db8:1:2:aaaa:bbbb:cccc:dddd" });
      expect(inside.status).toBe(200);
      const nextNet = await call(priya, "/api/office/queue", { ip: "2001:db8:1:3::1" });
      expect(nextNet.json.error).toBe("outside_office");
    } finally {
      await sql`update office_networks set active = false where label = 'Test v6'`;
    }
  });

  it("Leave office locks student data and Return to office opens it again", async () => {
    const leave = await call(priya, "/api/office/presence", { method: "POST", body: { outside: true } });
    expect(leave.status).toBe(200);
    const blocked = await call(priya, "/api/office/queue");
    expect(blocked.status).toBe(403);
    expect(blocked.json.error).toBe("outside_office");
    expect(blocked.json.simulated).toBe(true);
    const back = await call(priya, "/api/office/presence", { method: "POST", body: { outside: false } });
    expect(back.status).toBe(200);
    expect((await call(priya, "/api/office/queue")).status).toBe(200);
  });

  it("logs a record open and returns a viewId", async () => {
    const r = await call(priya, `/api/office/students/${aaravId}`);
    expect(r.status).toBe(200);
    expect(r.json.viewId).toMatch(/^[0-9a-f-]{36}$/);
    const [row] = await sql`select action, outcome, student_id from access_log where id = ${r.json.entry}`;
    expect(row).toMatchObject({ action: "open_record", outcome: "allowed", student_id: aaravId });
    expect(r.text).toContain("[[sealed:phone]]");
  });

  it("the register chain verifies and refuses an UPDATE", async () => {
    const [v] = await sql`select * from verify_access_log()`;
    expect(v.ok).toBe(true);
    await expect(sql`update access_log set ip = 'x' where id = (select max(id) from access_log)`).rejects.toThrow(/append-only/);
    await expect(sql`delete from access_log where id = (select max(id) from access_log)`).rejects.toThrow(/append-only/);
  });

  it("no full phone number or email appears in any office response", async () => {
    const bodies: string[] = [];
    for (const [a, path] of [
      [priya, "/api/office/queue"], [priya, "/api/office/presence"], [priya, "/api/office/meta"],
      [priya, "/api/office/students"], [priya, "/api/office/students?q=210"], [priya, "/api/office/students?view=needs_reply&sort=name"],
      [sunil, "/api/office/students?sort=last_contact&dir=desc"], [sunil, "/api/office/students?page=3"], [sunil, "/api/office/meta"],
    ] as const) {
      const r = await call(a, path);
      expect(r.status, path).toBe(200);
      bodies.push(r.text);
    }
    const list = await call(sunil, "/api/office/students?sort=reply_due");
    bodies.push(list.text);
    const ids: string[] = [aaravId, ...list.json.rows.slice(0, 8).map((r: { id: string }) => r.id)];
    for (const id of ids) {
      const r = await call(sunil, `/api/office/students/${id}`);
      expect(r.status).toBe(200);
      bodies.push(r.text);
    }
    const all = bodies.join("\n");
    // No run of 10 or more digits, with or without separators.
    expect(all.replace(/"[0-9a-f-]{36}"/g, "").replace(/"serverTime":\d+/g, "").match(/\+?\d[\d\s().-]{8,}\d/g)?.filter((m) => m.replace(/\D/g, "").length >= 10) ?? []).toEqual([]);
    // No plain email address (masked ones look like a•••@example.com).
    expect(all.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).toEqual([]);
    // And none of the real stored values for the opened students.
    const enc = await sql<{ enc_value: string }[]>`select enc_value from contact_points where student_id = any(${ids})`;
    expect(enc.length).toBeGreaterThan(0);
    for (const e of enc) {
      const v = decryptContactForGateway(e.enc_value);
      expect(all).not.toContain(v);
      expect(all).not.toContain(v.replace(/^\+91/, ""));
    }
  });
  it("locks the session after more than 30 different students in 10 minutes", async () => {
    const kavita = await login("kavita@example.com");
    const [{ prior }] = await sql<{ prior: number }[]>`select count(distinct student_id)::int as prior from access_log a join users u on u.id = a.actor_id
      where u.email = 'kavita@example.com' and action = 'open_record' and outcome = 'allowed' and at > now() - interval '10 minutes'`;
    const team = await sql<{ id: string }[]>`select s.id from students s join users u on u.team_id = s.team_id where u.email = 'kavita@example.com'
      and s.id not in (select student_id from access_log where actor_id = u.id and action = 'open_record' and at > now() - interval '10 minutes' and student_id is not null)
      order by s.id limit 40`;
    // Reviewer mode counts per browser and sign-in, so a fresh login starts at zero.
    void prior;
    const allowed = 30;
    for (let i = 0; i < allowed; i++) expect((await call(kavita, `/api/office/students/${team[i].id}`)).status, `open ${i + 1}`).toBe(200);
    const over = await call(kavita, `/api/office/students/${team[allowed].id}`);
    expect(over.status).toBe(423);
    expect(over.json.error).toBe("session_locked");
    // The session stays locked for everything, not just records.
    expect((await call(kavita, "/api/office/queue")).status).toBe(423);
    const alerts = await sql`select 1 from alerts a join users u on u.id = a.user_id where u.email = 'kavita@example.com' and a.kind = 'bulk_open' and a.created_at > now() - interval '1 minute'`;
    expect(alerts.length).toBeGreaterThan(0);
    // Another judge on the same demo account, in another browser, is not locked out.
    const nextJudge = await login("kavita@example.com");
    expect((await call(nextJudge, `/api/office/students/${team[allowed + 1].id}`)).status).toBe(200);
  });
  it("refuses Connected for a call that was never answered, on the server", async () => {
    const { startCall } = await import("@/lib/calls");
    const [u] = await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`;
    const started = await startCall(sql, { studentId: aaravId, userId: u.id, kind: "call", reviewerMode: true });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const path = `/api/office/calls/${started.call.id}`;
    expect((await call(priya, path, { method: "POST", body: { action: "end" } })).status).toBe(200);
    const bad = await call(priya, path, { method: "POST", body: { action: "outcome", outcome: "Connected", note: "Spoke to him" } });
    expect(bad.status).toBe(422);
    expect(bad.json.error).toBe("not_answered");
    const ok = await call(priya, path, { method: "POST", body: { action: "outcome", outcome: "No answer", note: "Rang out" } });
    expect(ok.status).toBe(200);
    expect(ok.json.outcome).toBe("No answer");
  });
  it("a reviewer whose browser was revoked gets back in with the reviewer code", async () => {
    const judge = await login("rahul@example.com");
    expect((await call(judge, "/api/office/queue?poll=1")).status).toBe(200);
    const rev = await call(sunil, "/api/office/devices", { method: "POST", body: { deviceId: judge.deviceId, action: "revoke" } });
    expect(rev.status).toBe(200);
    const locked = await call(judge, "/api/office/queue?poll=1");
    expect(locked.status).toBe(401);
    expect(locked.json.error).toBe("device_revoked");
    const again = await login("rahul@example.com");
    expect((await call(again, "/api/office/queue?poll=1")).status).toBe(200);
  });

  it("a reviewer whose network was switched off gets back in with the reviewer code", async () => {
    const ip = "203.0.113.77";
    const judge = await login("nisha@example.com", ip);
    expect((await call(judge, "/api/office/queue?poll=1", { ip })).status).toBe(200);
    const [net] = await sql<{ id: string }[]>`select id from office_networks where active and label = 'Reviewer network' and cidr like '203.0.113.%' order by created_at desc limit 1`;
    expect((await call(sunil, "/api/office/networks", { method: "POST", body: { networkId: net.id, active: false } })).status).toBe(200);
    const out = await call(judge, "/api/office/queue?poll=1", { ip });
    expect(out.status).toBe(403);
    expect(out.json.error).toBe("outside_office");
    const { POST } = await import("@/app/api/auth/reviewer-network/route");
    const body = JSON.stringify({ code: process.env.REVIEWER_CODE });
    const h = await sigHeaders(judge.key, judge.deviceId, "POST", "/api/auth/reviewer-network", body);
    const back = await POST(req("/api/auth/reviewer-network", { method: "POST", ip, headers: { cookie: judge.cookie, "content-type": "application/json", ...h }, body }));
    expect(back.status).toBe(200);
    expect((await call(judge, "/api/office/queue?poll=1", { ip })).status).toBe(200);
  });

  it("wrong passwords lock a demo account only from that network", async () => {
    const { POST } = await import("@/app/api/auth/login/route");
    const tryLogin = (ip: string, password: string) =>
      POST(req("/api/auth/login", { method: "POST", ip, headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "imran@example.com", password }) }));
    const badIp = "198.51.100.23";
    for (let i = 0; i < 5; i++) expect((await tryLogin(badIp, "wrong-" + i)).status).toBe(401);
    expect((await tryLogin(badIp, process.env.DEMO_PASSWORD!)).status).toBe(429);
    expect((await tryLogin("198.51.100.99", process.env.DEMO_PASSWORD!)).status).toBe(200);
    await sql`delete from rate_events where key like 'login-%' and key like '%198.51.100.%'`;
  });

  it("reviewer reset puts a demo persona back and keeps every register entry", async () => {
    const { resetPersona, personaStudentId } = await import("@/lib/demo");
    const { stopAllContact } = await import("@/lib/receipt");
    const id = (await personaStudentId(sql, "kabir"))!;
    await stopAllContact(sql, id);
    await sql`update students set stage = 'lost', lost_reason = 'Chose another college', owner_id = null where id = ${id}`;
    await sql`insert into interactions (student_id, channel, direction, body_redacted) values (${id}, 'note', 'internal', 'demo change')`;
    const [{ logs }] = await sql<{ logs: number }[]>`select count(*)::int as logs from access_log where student_id = ${id}`;
    const r = await resetPersona(sql, "kabir");
    expect(r.ok).toBe(true);
    const [after] = await sql<{ stage: string; consent_status: string; owner: string | null; n: number }[]>`
      select s.stage, s.consent_status, u.email as owner, (select count(*)::int from interactions i where i.student_id = s.id) n
      from students s left join users u on u.id = s.owner_id where s.id = ${id}`;
    expect(after.consent_status).toBe("given");
    expect(after.owner).toBe("priya@example.com");
    const [snap] = await sql<{ n: number; stage: string }[]>`select jsonb_array_length(data->'tables'->'interactions')::int as n, data->'student'->>'stage' as stage from demo_snapshots where persona = 'kabir'`;
    expect(after.n).toBe(snap.n);
    expect(after.stage).toBe(snap.stage);
    const [{ logs2 }] = await sql<{ logs2: number }[]>`select count(*)::int as logs2 from access_log where student_id = ${id}`;
    expect(logs2).toBeGreaterThanOrEqual(logs);
    const [chain] = await sql<{ ok: boolean }[]>`select ok from verify_access_log()`;
    expect(chain.ok).toBe(true);
  });
  it("follow-ups: add, list on Today, mark done, and the next step follows", async () => {
    const [st] = await sql<{ id: string }[]>`select s.id from students s join users u on u.id = s.owner_id where u.email = 'priya@example.com' and not s.is_demo_persona limit 1`;
    const due = new Date(Date.now() + 30 * 60000).toISOString();
    const add = await call(priya, `/api/office/students/${st.id}/follow-ups`, { method: "POST", body: { what: "Share hostel fees", dueAt: due, channel: "whatsapp" } });
    expect(add.status).toBe(200);
    const today = await call(priya, "/api/office/follow-ups?tab=today");
    expect(today.status).toBe(200);
    expect(today.json.rows.some((r: { id: string }) => r.id === add.json.id)).toBe(true);
    const [s1] = await sql<{ next_step: string }[]>`select next_step from students where id = ${st.id}`;
    expect(s1.next_step).toBeTruthy();
    expect((await call(priya, `/api/office/follow-ups/${add.json.id}`, { method: "POST", body: { action: "done" } })).status).toBe(200);
    const done = await call(priya, "/api/office/follow-ups?tab=done");
    expect(done.json.rows.some((r: { id: string }) => r.id === add.json.id)).toBe(true);
    // A phone number in a follow-up is refused.
    expect((await call(priya, `/api/office/students/${st.id}/follow-ups`, { method: "POST", body: { what: "Call 00000 12345", dueAt: due, channel: "call" } })).status).toBe(422);
  });

  it("follow-ups are scoped on the server: a counsellor sees only their own, and can't touch another's", async () => {
    const list = await call(priya, "/api/office/follow-ups?tab=week");
    const [p] = await sql<{ id: string }[]>`select id from users where email = 'priya@example.com'`;
    const ids = list.json.rows.map((r: { studentId: string }) => r.studentId);
    if (ids.length) {
      const owners = await sql<{ owner_id: string }[]>`select distinct owner_id from students where id in ${sql(ids)}`;
      expect(owners.every((o) => o.owner_id === p.id)).toBe(true);
    }
    const [other] = await sql<{ id: string; sid: string }[]>`select f.id, f.student_id as sid from follow_ups f join students s on s.id = f.student_id join users u on u.id = s.owner_id
      where u.email = 'rahul@example.com' and f.done_at is null limit 1`;
    expect((await call(priya, `/api/office/follow-ups/${other.id}`, { method: "POST", body: { action: "done" } })).status).toBe(404);
    expect((await call(priya, `/api/office/students/${other.sid}/note`, { method: "POST", body: { text: "hi" } })).status).toBe(404);
    // A manager has no follow-ups list.
    expect((await call(sunil, "/api/office/follow-ups?tab=today")).status).toBe(403);
  });

  it("internal note is saved on the timeline, never sent, and refuses contact details", async () => {
    const [st] = await sql<{ id: string }[]>`select s.id from students s join users u on u.id = s.owner_id where u.email = 'priya@example.com' and not s.is_demo_persona limit 1`;
    const ok = await call(priya, `/api/office/students/${st.id}/note`, { method: "POST", body: { text: "Father prefers calls after 7 PM." } });
    expect(ok.status).toBe(200);
    const [ix] = await sql<{ channel: string; direction: string }[]>`select channel, direction from interactions where id = ${ok.json.id}`;
    expect(ix).toEqual({ channel: "note", direction: "internal" });
    expect((await call(priya, `/api/office/students/${st.id}/note`, { method: "POST", body: { text: "mail a.b@gmail.com" } })).status).toBe(422);
  });

  it("interest and documents checklist save, and only known documents are accepted", async () => {
    const [st] = await sql<{ id: string }[]>`select s.id from students s join users u on u.id = s.owner_id where u.email = 'priya@example.com' and not s.is_demo_persona limit 1`;
    expect((await call(priya, `/api/office/students/${st.id}/interest`, { method: "POST", body: { interest: "high" } })).status).toBe(200);
    expect((await call(priya, `/api/office/students/${st.id}/interest`, { method: "POST", body: { interest: "very" } })).status).toBe(400);
    expect((await call(priya, `/api/office/students/${st.id}/documents`, { method: "POST", body: { name: "Class 12 marksheet", status: "received" } })).status).toBe(200);
    expect((await call(priya, `/api/office/students/${st.id}/documents`, { method: "POST", body: { name: "Passport scan", status: "received" } })).status).toBe(400);
    const rec = await call(priya, `/api/office/students/${st.id}`);
    expect(rec.json.student.interest).toBe("high");
    expect(rec.json.documents.find((d: { name: string }) => d.name === "Class 12 marksheet").status).toBe("received");
    expect(rec.json.documents.length).toBeGreaterThanOrEqual(4);
  });

  it("reviewer sign-in moves stale seeded data forward, and leaves reviewers' rows and the register alone", async () => {
    const [seededIx] = await sql<{ id: string; created_at: Date }[]>`select id, created_at from interactions where seeded order by created_at desc limit 1`;
    const [mine] = await sql<{ id: string; created_at: Date }[]>`insert into interactions (student_id, channel, direction, body_redacted, seeded)
      select student_id, 'note', 'internal', 'reviewer note', false from interactions where id = ${seededIx.id} returning id, created_at`;
    const [waiting] = await sql<{ id: string; waiting_since: Date }[]>`select id, waiting_since from students s where seeded and waiting_since is not null
      and not exists (select 1 from interactions i where i.student_id = s.id and not i.seeded) limit 1`;
    const [log] = await sql<{ id: number; at: Date }[]>`select id, at from access_log order by id desc limit 1`;
    await sql`update demo_clock set anchor = now() - interval '5 hours'`;
    await login("aditya@example.com");
    const [a] = await sql<{ created_at: Date }[]>`select created_at from interactions where id = ${seededIx.id}`;
    const [b] = await sql<{ created_at: Date }[]>`select created_at from interactions where id = ${mine.id}`;
    const [w] = await sql<{ waiting_since: Date }[]>`select waiting_since from students where id = ${waiting.id}`;
    const [l] = await sql<{ at: Date }[]>`select at from access_log where id = ${log.id}`;
    const hours = (x: Date, y: Date) => (x.getTime() - y.getTime()) / 3600000;
    expect(hours(a.created_at, seededIx.created_at)).toBeGreaterThan(4.9);
    expect(hours(w.waiting_since, waiting.waiting_since)).toBeGreaterThan(4.9);
    expect(b.created_at.getTime()).toBe(mine.created_at.getTime());
    expect(l.at.getTime()).toBe(log.at.getTime());
    // A second sign-in right after doesn't move anything again.
    await login("aditya@example.com");
    const [a2] = await sql<{ created_at: Date }[]>`select created_at from interactions where id = ${seededIx.id}`;
    expect(a2.created_at.getTime()).toBe(a.created_at.getTime());
  });

});
