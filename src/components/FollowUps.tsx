"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { DataTable, type Column } from "./DataTable";
import { StageMark } from "./icons";
import { dayLabel, fmtTime24 } from "@/lib/time";

type Row = { id: string; dueAt: string; doneAt: string | null; what: string; channel: string; studentId: string; student: string; stage: string; counsellor: string | null };
const TABS = [{ id: "today", label: "Today" }, { id: "overdue", label: "Overdue" }, { id: "week", label: "This week" }, { id: "done", label: "Done" }] as const;
const HOW: Record<string, string> = { call: "Call", whatsapp: "WhatsApp", sms: "SMS", email: "Email", video: "Video", walkin: "Visit" };

function when(iso: string, now: number) {
  const d = new Date(iso);
  const label = dayLabel(d) === "Today" ? fmtTime24(d) : `${dayLabel(d)} ${fmtTime24(d)}`;
  return <span className={"num " + (d.getTime() < now ? "late" : d.getTime() < now + 2 * 3600000 ? "due" : "")}>{label}</span>;
}

export function FollowUps() {
  const { me } = useOffice();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (params.get("tab") ?? "today") as (typeof TABS)[number]["id"];
  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const now = Date.now();

  const go = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) { if (v === null) p.delete(k); else p.set(k, v); }
    router.replace(`${pathname}${p.toString() ? "?" + p : ""}`, { scroll: false });
  };

  const load = useCallback(async () => {
    setRows(null); setError(null);
    const r = await officeFetch<{ rows: Row[]; total: number; counts: Record<string, number> }>(`/api/office/follow-ups?tab=${tab}&page=${page}`);
    if (r.ok) { setRows(r.data.rows); setTotal(r.data.total); setCounts(r.data.counts); }
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "Follow-ups didn't load.");
  }, [tab, page]);
  useEffect(() => { load(); }, [load]);

  async function toggle(r: Row) {
    const res = await officeFetch(`/api/office/follow-ups/${r.id}`, { method: "POST", body: { action: r.doneAt ? "reopen" : "done" } });
    if (res.ok) load(); else setError(res.data.message ?? "That didn't save.");
  }

  const columns: Column<Row>[] = [
    { key: "due", label: "Due", render: (r) => r.doneAt ? <span className="num soft">{dayLabel(new Date(r.dueAt))} {fmtTime24(new Date(r.dueAt))}</span> : when(r.dueAt, now) },
    { key: "student", label: "Student", name: true, render: (r) => <Link href={`/desk?student=${r.studentId}`}>{r.student}</Link>, title: (r) => r.student },
    { key: "what", label: "What to do", render: (r) => r.what, title: (r) => r.what },
    { key: "how", label: "How", render: (r) => HOW[r.channel] ?? r.channel },
    { key: "stage", label: "Stage", render: (r) => <StageMark stage={r.stage} /> },
    { key: "owner", label: "Counsellor", hidden: me.role === "counsellor", render: (r) => r.counsellor ?? <span className="soft">Not assigned</span> },
    { key: "status", label: "Status", render: (r) => r.doneAt ? <span className="soft">Done</span> : new Date(r.dueAt).getTime() < now ? <span className="late">Overdue</span> : "Open" },
    { key: "act", label: "", align: "right", render: (r) => <button className="btn" style={{ height: 28 }} onClick={() => toggle(r)}>{r.doneAt ? "Reopen" : "Done"}</button> },
  ];
  const from = total ? (page - 1) * 25 + 1 : 0;
  const to = Math.min(total, page * 25);

  return (
    <div className="pane page flex-1" style={{ borderLeft: "1px solid var(--color-line)" }}>
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Follow-ups</h1>
        <button className="btn btn-p" style={{ marginLeft: "auto" }} onClick={() => setAdding(true)}>Add follow-up</button>
      </div>
      <div className="views" role="group" aria-label="Follow-up views">
        {TABS.map((t) => <button key={t.id} aria-pressed={tab === t.id} onClick={() => go({ tab: t.id === "today" ? null : t.id, page: null })}>{t.label}{t.id !== "done" && counts[t.id] !== undefined ? `, ${counts[t.id]}` : ""}</button>)}
      </div>
      {adding && <AddFollowUp onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
      <DataTable
        caption="Follow-ups"
        columns={columns}
        rows={rows}
        rowKey={(r) => r.id}
        error={error}
        onRetry={load}
        empty={<span className="soft">{tab === "done" ? "Nothing done in the last 14 days." : tab === "overdue" ? "Nothing overdue." : "Nothing due. Add a follow-up from a student's record or here."}</span>}
        card={(r) => (
          <div>
            <div className="flex justify-between gap-2"><Link href={`/desk?student=${r.studentId}`} className="font-medium">{r.student}</Link>{r.doneAt ? <span className="soft">Done</span> : when(r.dueAt, now)}</div>
            <div className="flex justify-between gap-2 mt-1 items-center"><span className="soft text-sm">{r.what}. {HOW[r.channel] ?? r.channel}</span><button className="btn" style={{ height: 28 }} onClick={() => toggle(r)}>{r.doneAt ? "Reopen" : "Done"}</button></div>
          </div>
        )}
      />
      <div className="foot">
        <span className="soft num">{rows && total ? `${from} to ${to} of ${total}.` : ""}</span>
        <button className="btn" disabled={page <= 1 || !rows} onClick={() => go({ page: String(page - 1) })}>Previous</button>
        <button className="btn" disabled={to >= total || !rows} onClick={() => go({ page: String(page + 1) })}>Next</button>
      </div>
    </div>
  );
}

function AddFollowUp({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; name: string; course: string }[]>([]);
  const [student, setStudent] = useState<{ id: string; name: string } | null>(null);
  const [what, setWhat] = useState("");
  const [at, setAt] = useState(() => { const d = new Date(Date.now() + 2 * 3600000); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; });
  const [how, setHow] = useState("call");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (student || q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      const r = await officeFetch<{ rows: { id: string; name: string; course: string }[] }>(`/api/office/students?q=${encodeURIComponent(q.trim())}`);
      if (r.ok) setFound(r.data.rows.slice(0, 6));
    }, 300);
    return () => clearTimeout(t);
  }, [q, student]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!student) return;
    setErr(null);
    const r = await officeFetch(`/api/office/students/${student.id}/follow-ups`, { method: "POST", body: { what: what.trim(), dueAt: new Date(at).toISOString(), channel: how } });
    if (r.ok) onSaved(); else setErr(r.data.message ?? "That didn't save.");
  }

  return (
    <form onSubmit={save} className="px-6 py-3 flex flex-wrap gap-2 items-start" style={{ borderBottom: "1px solid var(--color-line)", background: "var(--color-wash)" }} aria-label="Add follow-up">
      <div className="relative" style={{ width: 220 }}>
        {student ? (
          <div className="input flex items-center justify-between" style={{ height: 32 }}><span className="truncate">{student.name}</span><button type="button" className="soft underline text-sm" onClick={() => { setStudent(null); setQ(""); }}>Change</button></div>
        ) : (
          <input className="input" style={{ height: 32 }} aria-label="Student" placeholder="Student name" value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoFocus />
        )}
        {!student && found.length > 0 && (
          <div className="absolute z-10 w-full" style={{ background: "#fff", border: "1px solid var(--color-line)", top: 34 }}>
            {found.map((f) => <button type="button" key={f.id} className="block w-full text-left px-2 py-1.5 hover:bg-[var(--color-wash)]" onClick={() => { setStudent(f); setFound([]); }}>{f.name} <span className="soft text-sm">{f.course}</span></button>)}
          </div>
        )}
      </div>
      <input className="input" style={{ height: 32, width: 240 }} aria-label="What to do" placeholder="What to do" value={what} onChange={(e) => setWhat(e.target.value)} maxLength={160} />
      <input className="input" style={{ height: 32, width: 200 }} type="datetime-local" aria-label="When" value={at} onChange={(e) => setAt(e.target.value)} />
      <select className="select" style={{ height: 32 }} aria-label="How" value={how} onChange={(e) => setHow(e.target.value)}>{Object.entries(HOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <button className="btn btn-p" style={{ height: 32 }} disabled={!student || !what.trim() || !at}>Add</button>
      <button type="button" className="btn" style={{ height: 32 }} onClick={onClose}>Cancel</button>
      {err && <p className="late text-sm w-full" role="alert">{err}</p>}
    </form>
  );
}
