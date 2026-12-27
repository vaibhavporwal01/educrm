"use client";
import "./leads.css";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { DataTable, type Column } from "./DataTable";
import { dayLabel, fmtTime24, STAGE_LABEL } from "@/lib/time";

type Row = { id: number; at: string; person: string | null; role: string | null; action: string; outcome: string; detail: Record<string, unknown>; student: string | null; device: string | null };
type Data = { rows: Row[]; total: number; page: number; people: { id: string; name: string }[]; scope: "all" | "team" | "own" };
type Check = { ok: boolean; checked: number; firstBadId: number | null; entry?: number };

const ROLE: Record<string, string> = { counsellor: "Counsellor", lead: "Team lead", manager: "Manager" };
const REFUSED: Record<string, string> = {
  not_signed_in: "not signed in", session_locked: "session locked", no_device_proof: "no device key", device_revoked: "device revoked", device_pending: "device not approved",
  stale_request: "old request", replayed: "copied request", bad_signature: "bad signature", outside_office: "outside office", not_allowed: "not allowed",
  not_found: "not found", bad_request: "not valid", wrong_code: "wrong code", wrong_password: "wrong password", rate_limited: "too many tries",
};
const ACTION: Record<string, string> = {
  open_record: "Opened record", view_history: "Viewed stage history", list_students: "Loaded list", list_pipeline: "Loaded pipeline", load_queue: "Loaded queue",
  load_team: "Loaded team page", load_overview: "Loaded overview", list_register: "Read the register", load_analytics: "Opened analytics",
  change_stage: "Changed stage", assign_student: "Assigned student", reassign_student: "Reassigned student", set_availability: "Changed availability",
  sign_in: "Signed in", register_device: "Registered browser", bind_device: "Used registered browser", add_reviewer_network: "Added reviewer network",
  leave_office: "Left office, simulated", return_office: "Returned to office", approve_device: "Approved device", revoke_device: "Revoked device",
  remove_network: "Switched off network", verify_register: "Checked the register", presence: "Checked office access",
};

function actionText(r: Row) {
  const d = r.detail;
  const route = r.action.match(/^(GET|POST|PUT|PATCH|DELETE) \/api\/office\/(.+)$/);
  let base = ACTION[r.action]
    ?? (route ? `Tried to ${route[1] === "GET" ? "open" : "change"} ${route[2].replace(/\/[0-9a-f-]{36}/g, "").replace(/[/_-]/g, " ")}` : r.action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()));
  if (typeof d.count === "number" && r.action.startsWith("l")) base += `, ${d.count} row${d.count === 1 ? "" : "s"}`;
  if (r.action === "change_stage" && typeof d.to === "string") base += `, to ${STAGE_LABEL[d.to] ?? d.to}`;
  if (r.action === "verify_register") base += d.ok === false ? ", broken" : d.ok ? ", intact" : "";
  return base;
}

function when(iso: string) {
  const d = new Date(iso);
  const l = dayLabel(d);
  const t = `${fmtTime24(d)}:${String(new Date(d.getTime() + 330 * 60000).getUTCSeconds()).padStart(2, "0")}`;
  return l === "Today" ? t : `${l} ${t}`;
}

export function Register() {
  const { me } = useOffice();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [check, setCheck] = useState<Check | { error: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);

  const setParams = useCallback((patch: Record<string, string | null>, resetPage = true) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (!v) p.delete(k); else p.set(k, v); }
    if (resetPage) p.delete("page");
    router.replace(`${pathname}${p.toString() ? "?" + p : ""}`, { scroll: false });
  }, [params, pathname, router]);

  const load = useCallback(async () => {
    setData(null); setError(null);
    const r = await officeFetch<Data>(`/api/office/register${params.toString() ? "?" + params : ""}`);
    if (r.ok) setData(r.data);
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "The register didn't load.");
  }, [params]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setTimeout(() => { if ((params.get("q") ?? "") !== q.trim()) setParams({ q: q.trim() }); }, 350);
    return () => clearTimeout(t);
  }, [q, params, setParams]);

  async function verify() {
    setChecking(true); setCheck(null);
    const r = await officeFetch<Check>("/api/office/register/verify", { method: "POST" });
    setChecking(false);
    if (r.ok) setCheck(r.data); else if (r.data.error !== "outside_office") setCheck({ error: r.data.message ?? "The check didn't run." });
  }

  const filtered = ["person", "action", "result", "q"].some((k) => params.get(k));
  const clear = () => { setQ(""); router.replace(pathname); };
  const total = data?.total ?? 0;
  const from = total ? (page - 1) * 25 + 1 : 0;
  const to = Math.min(total, page * 25);

  const columns: Column<Row>[] = [
    { key: "id", label: "Entry", render: (r) => <span className="num">{r.id.toLocaleString("en-IN")}</span> },
    { key: "at", label: "Time", render: (r) => <span className="num">{when(r.at)}</span> },
    { key: "person", label: "Person", name: true, render: (r) => <span className="font-medium">{r.person ?? "Unknown"}</span> },
    { key: "role", label: "Role", render: (r) => (r.role ? ROLE[r.role] ?? r.role : "None") },
    { key: "action", label: "Action", render: (r) => actionText(r), title: (r) => actionText(r) },
    { key: "student", label: "Student", render: (r) => r.student === "Not on your list" ? <span className="soft">Not on your list</span> : r.student ?? "", title: (r) => r.student ?? undefined },
    { key: "device", label: "Device", render: (r) => r.device ?? <span className="soft">Not registered</span>, title: (r) => r.device ?? undefined },
    { key: "result", label: "Result", render: (r) => r.outcome === "allowed" ? "Allowed" : <span className="late">Refused, {REFUSED[String(r.detail.code ?? "")] ?? String(r.detail.code ?? "refused").replace(/_/g, " ")}</span> },
  ];

  const scopeText = data?.scope === "own" ? "Your own entries." : data?.scope === "team" ? "Entries by your team." : "Every entry.";

  return (
    <div className="pane page flex-1">
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Access register</h1>
        <span className="soft hidden md:inline">Every view and every refusal. Entries can&apos;t be edited.</span>
        <button className="btn btn-p right" onClick={verify} disabled={checking}>{checking ? "Checking" : "Check the register"}</button>
      </div>
      {check && (
        <p className={"msg " + ("error" in check || !check.ok ? "late" : "")} role="status" style={{ borderBottom: "1px solid var(--color-line)" }}>
          {"error" in check ? check.error
            : check.ok ? `All ${check.checked.toLocaleString("en-IN")} entries checked. The chain is intact: no entry was changed or removed.`
            : `The chain breaks at entry ${check.firstBadId?.toLocaleString("en-IN")}. Something changed the register after it was written.`}
        </p>
      )}
      <div className="bar">
        {me.role !== "counsellor" && (
          <select className="select" aria-label="Person" value={params.get("person") ?? ""} onChange={(e) => setParams({ person: e.target.value })}>
            <option value="">Everyone</option>
            {data?.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <select className="select" aria-label="Action" value={params.get("action") ?? ""} onChange={(e) => setParams({ action: e.target.value })}>
          <option value="">All actions</option>
          <option value="opened">Opened records</option>
          <option value="lists">Loaded lists</option>
          <option value="changes">Changes</option>
          <option value="messages">Messages and calls</option>
          <option value="security">Sign-in and devices</option>
        </select>
        <select className="select" aria-label="Result" value={params.get("result") ?? ""} onChange={(e) => setParams({ result: e.target.value })}>
          <option value="">Allowed and refused</option>
          <option value="allowed">Allowed</option>
          <option value="denied">Refused</option>
        </select>
        <input className="find" type="search" aria-label="Find a student or entry" placeholder="Student or entry number" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
        {filtered && <button className="soft underline text-sm" onClick={clear}>Clear filters</button>}
        <span className="soft text-sm right">{scopeText}</span>
      </div>
      <DataTable caption="Access register" columns={columns} rows={data ? data.rows : null} rowKey={(r) => String(r.id)} error={error} onRetry={load}
        empty={filtered ? <span>No entries match. <button className="underline" onClick={clear}>Clear filters.</button></span> : <span className="soft">No entries yet.</span>}
        card={(r) => (
          <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--color-line)" }}>
            <div className="flex justify-between gap-2"><b className="font-medium">{r.person ?? "Unknown"}</b><span className="soft num">{when(r.at)}</span></div>
            <div className="text-sm mt-1">{actionText(r)}{r.student ? `, ${r.student}` : ""}</div>
            <div className="text-sm">{r.outcome === "allowed" ? <span className="soft">Allowed, entry {r.id}</span> : <span className="late">Refused, entry {r.id}</span>}</div>
          </div>
        )} />
      <div className="foot">
        <span className="soft num">{data ? (total ? `${from} to ${to} of ${total.toLocaleString("en-IN")}` : "") : ""}</span>
        <button className="btn" disabled={page <= 1 || !data} onClick={() => setParams({ page: String(page - 1) }, false)}>Previous</button>
        <button className="btn" disabled={to >= total || !data} onClick={() => setParams({ page: String(page + 1) }, false)}>Next</button>
      </div>
    </div>
  );
}
