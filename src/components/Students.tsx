"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { DataTable, type Column } from "./DataTable";
import { StageMark } from "./icons";
import { CHANNEL_LABEL, fmtWhen, STAGE_LABEL } from "@/lib/time";

type Row = {
  id: string; name: string; course: string; stage: string; interest: string | null; source: string; counsellor?: string | null;
  lastContactAt: string | null; lastContactChannel: string | null; replyDueAt: string | null; nextStep: string | null; mobile: string | null;
};
type Meta = { courses: string[]; sources: string[]; counsellors: { id: string; name: string }[] };

const VIEWS = [
  { id: "all", label: "All" },
  { id: "needs_reply", label: "Needs reply" },
  { id: "new_today", label: "New today" },
  { id: "high_interest", label: "High interest" },
  { id: "no_contact_7d", label: "No contact in 7 days" },
];

function replyDue(iso: string | null, now: number) {
  if (!iso) return <span className="soft">None</span>;
  const mins = Math.round((new Date(iso).getTime() - now) / 60000);
  if (mins < 0) {
    const m = -mins;
    return <span className="late num">{m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`} late</span>;
  }
  return <span className="due num">{mins} min left</span>;
}

export function Students() {
  const { me } = useOffice();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [q, setQ] = useState(params.get("q") ?? "");
  const now = Date.now();

  const get = (k: string, d = "") => params.get(k) ?? d;
  const view = get("view", "all");
  const sort = get("sort", "reply_due");
  const dir = (get("dir", "asc") as "asc" | "desc");
  const page = Math.max(1, Number(get("page", "1")) || 1);

  const setParams = useCallback((patch: Record<string, string | null>, resetPage = true) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === "") p.delete(k); else p.set(k, v); }
    if (resetPage) p.delete("page");
    router.replace(`${pathname}${p.toString() ? "?" + p.toString() : ""}`, { scroll: false });
  }, [params, pathname, router]);

  const load = useCallback(async () => {
    setRows(null); setError(null);
    const p = new URLSearchParams(params.toString());
    const r = await officeFetch<{ rows: Row[]; total: number }>(`/api/office/students${p.toString() ? "?" + p.toString() : ""}`);
    if (r.ok) { setRows(r.data.rows); setTotal(r.data.total); }
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "The list didn't load.");
  }, [params]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { officeFetch<Meta>("/api/office/meta").then((r) => r.ok && setMeta(r.data)); }, []);

  // Search runs on the server, a moment after typing stops.
  useEffect(() => {
    const t = setTimeout(() => { if ((params.get("q") ?? "") !== q.trim()) setParams({ q: q.trim() }); }, 350);
    return () => clearTimeout(t);
  }, [q, params, setParams]);

  const onSort = (key: string) => setParams({ sort: key, dir: sort === key && dir === "asc" ? "desc" : "asc" }, false);
  const filtered = ["q", "stage", "course", "source", "owner"].some((k) => params.get(k)) || view !== "all";
  const clear = () => { setQ(""); router.replace(pathname); };

  const columns: Column<Row>[] = [
    { key: "name", label: "Student", sortKey: "name", name: true, render: (r) => <Link href={`/desk?student=${r.id}`}>{r.name}</Link>, title: (r) => r.name },
    { key: "course", label: "Course", sortKey: "course", render: (r) => r.course, title: (r) => r.course },
    { key: "stage", label: "Stage", sortKey: "stage", render: (r) => <StageMark stage={r.stage} /> },
    { key: "interest", label: "Interest", sortKey: "interest", render: (r) => r.interest ? r.interest[0].toUpperCase() + r.interest.slice(1) : <span className="soft">Not set</span> },
    { key: "source", label: "Source", sortKey: "source", render: (r) => r.source },
    { key: "owner", label: "Counsellor", sortKey: "owner", hidden: me.role === "counsellor", render: (r) => r.counsellor ?? <span className="due">Not assigned</span>, title: (r) => r.counsellor ?? undefined },
    { key: "last", label: "Last contact", sortKey: "last_contact", render: (r) => r.lastContactAt ? <span className="num">{CHANNEL_LABEL[r.lastContactChannel ?? ""] ?? "Contact"}, {fmtWhen(new Date(r.lastContactAt)).replace(/^Today /, "")}</span> : <span className="soft">None</span> },
    { key: "due", label: "Reply due", sortKey: "reply_due", render: (r) => replyDue(r.replyDueAt, now) },
    { key: "next", label: "Next step", sortKey: "next_step", render: (r) => r.nextStep ?? <span className="soft">None</span>, title: (r) => r.nextStep ?? undefined },
    { key: "mobile", label: "Mobile", render: (r) => <span className="num">{r.mobile ?? ""}</span> },
  ];

  const from = total ? (page - 1) * 25 + 1 : 0;
  const to = Math.min(total, page * 25);

  return (
    <div className="pane page flex-1" style={{ borderLeft: "1px solid var(--color-line)" }}>
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Students</h1>
        <span className="soft num">{rows ? total.toLocaleString("en-IN") : ""}</span>
      </div>
      <div className="views" role="group" aria-label="Saved views">
        {VIEWS.map((v) => <button key={v.id} aria-pressed={view === v.id} onClick={() => setParams({ view: v.id === "all" ? null : v.id })}>{v.label}</button>)}
      </div>
      <div className="bar">
        <input className="find" type="search" aria-label="Search students" placeholder="Name, course or last 3 digits" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} />
        <select className="select" aria-label="Stage" value={get("stage")} onChange={(e) => setParams({ stage: e.target.value })}>
          <option value="">All stages</option>
          {Object.entries(STAGE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select className="select" aria-label="Course" value={get("course")} onChange={(e) => setParams({ course: e.target.value })}>
          <option value="">All courses</option>
          {meta?.courses.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="select" aria-label="Source" value={get("source")} onChange={(e) => setParams({ source: e.target.value })}>
          <option value="">All sources</option>
          {meta?.sources.map((c) => <option key={c}>{c}</option>)}
        </select>
        {me.role !== "counsellor" && (
          <select className="select" aria-label="Counsellor" value={get("owner")} onChange={(e) => setParams({ owner: e.target.value })}>
            <option value="">All counsellors</option>
            {meta?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        {filtered && <button className="soft underline text-sm" onClick={clear}>Clear filters</button>}
      </div>
      <DataTable
        caption="Students"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        sort={{ key: sort, dir }}
        onSort={onSort}
        error={error}
        onRetry={load}
        empty={filtered ? <span>No students match. <button className="underline" onClick={clear}>Clear filters.</button></span> : <span className="soft">No students yet. New enquiries appear here.</span>}
        card={(r) => (
          <Link href={`/desk?student=${r.id}`}>
            <div className="flex justify-between gap-2"><b className="font-medium">{r.name}</b>{replyDue(r.replyDueAt, now)}</div>
            <div className="soft text-sm mt-1"><StageMark stage={r.stage} /></div>
          </Link>
        )}
      />
      <div className="foot">
        <span className="soft num">{rows ? (total ? `${from} to ${to} of ${total.toLocaleString("en-IN")}. Lists can't be downloaded.` : "Lists can't be downloaded.") : ""}</span>
        <button className="btn" disabled={page <= 1 || !rows} onClick={() => setParams({ page: String(page - 1) }, false)}>Previous</button>
        <button className="btn" disabled={to >= total || !rows} onClick={() => setParams({ page: String(page + 1) }, false)}>Next</button>
      </div>
    </div>
  );
}
