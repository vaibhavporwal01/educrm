"use client";
import "./leads.css";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { DataTable, type Column } from "./DataTable";
import { StageMark } from "./icons";
import { fmtDuration, fmtWhen } from "@/lib/time";

type Suggestion = { id: string; name: string; reason: string } | null;
type Waiting = { id: string; name: string; course: string; language: string; source: string; waitingSince: string; suggestion: Suggestion };
type Person = { id: string; name: string; languages: string[]; availability: string; team: string | null; open: number; late: number; followUpsToday: number; usualFirstReply: number | null; enrolled: number };
type Alert = { id: string; kind: string; severity: string; detail: string; at: string };
type Data = { team: { id: string; name: string } | null; teams: { id: string; name: string }[]; unassigned: Waiting[]; workload: Person[]; alerts: Alert[] };
type OpenStudent = { id: string; name: string; course: string; stage: string };

const AVAIL: Record<string, string> = { available: "Available", on_break: "On break", on_leave: "On leave" };
const ALERT_TITLE: Record<string, string> = {
  outside_office: "Opened outside the office", bulk_open: "Too many records opened", possible_duplicate: "Possible duplicate", shared_number: "Shared number",
};

function waited(iso: string, now: number) {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000));
  return <span className={(m >= 15 ? "late" : "due") + " num"}>{fmtDuration(m)}</span>;
}

export function Team() {
  const { me } = useOffice();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [team, setTeam] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const now = Date.now();

  const load = useCallback(async () => {
    setError(null);
    const r = await officeFetch<Data>(`/api/office/team${team ? `?team=${team}` : ""}`);
    if (r.ok) setData(r.data);
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "The team page didn't load.");
  }, [team]);
  useEffect(() => { setData(null); load(); }, [load]);

  // Assign dialog
  const assignRef = useRef<HTMLDialogElement>(null);
  const [assigning, setAssigning] = useState<Waiting | null>(null);
  const [assignTo, setAssignTo] = useState("");
  // Reassign dialog
  const reRef = useRef<HTMLDialogElement>(null);
  const [from, setFrom] = useState<Person | null>(null);
  const [fromStudents, setFromStudents] = useState<OpenStudent[] | null>(null);
  const [reStudent, setReStudent] = useState("");
  const [reTo, setReTo] = useState("");
  const [reWhy, setReWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [dlgErr, setDlgErr] = useState<string | null>(null);

  function openAssign(w: Waiting) {
    setAssigning(w); setAssignTo(w.suggestion?.id ?? ""); setDlgErr(null);
    assignRef.current?.showModal();
  }
  async function doAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!assigning || !assignTo) return;
    setBusy(true); setDlgErr(null);
    const r = await officeFetch<{ counsellor: string; reason: string }>("/api/office/team/assign", { method: "POST", body: { studentId: assigning.id, counsellorId: assignTo } });
    setBusy(false);
    if (r.ok) { assignRef.current?.close(); setMsg({ text: `${assigning.name} now with ${r.data.counsellor}. ${r.data.reason}.` }); load(); }
    else setDlgErr(r.data.message ?? "That didn't save. Try again.");
  }

  async function openReassign(p: Person) {
    setFrom(p); setFromStudents(null); setReStudent(""); setReTo(""); setReWhy(""); setDlgErr(null);
    reRef.current?.showModal();
    const q = new URLSearchParams({ owner: p.id, sort: "reply_due", view: "all" });
    const r = await officeFetch<{ rows: OpenStudent[] }>(`/api/office/students?${q}`);
    if (r.ok) setFromStudents(r.data.rows.filter((s) => s.stage !== "enrolled" && s.stage !== "lost"));
    else setDlgErr(r.data.message ?? "Their students didn't load.");
  }
  async function doReassign(e: React.FormEvent) {
    e.preventDefault();
    if (!reStudent || !reTo || reWhy.trim().length < 3) return;
    setBusy(true); setDlgErr(null);
    const r = await officeFetch<{ counsellor: string; followUpsMoved: number }>("/api/office/team/reassign", { method: "POST", body: { studentId: reStudent, counsellorId: reTo, reason: reWhy.trim() } });
    setBusy(false);
    if (r.ok) {
      reRef.current?.close();
      const n = r.data.followUpsMoved;
      setMsg({ text: `Moved to ${r.data.counsellor}${n ? `, with ${n} open follow-up${n === 1 ? "" : "s"}` : ""}. ${from?.name} stays in the history.` });
      load();
    } else setDlgErr(r.data.message ?? "That didn't save. Try again.");
  }

  async function setAvail(p: Person, availability: string) {
    const r = await officeFetch("/api/office/team/availability", { method: "POST", body: { userId: p.id, availability } });
    if (r.ok) { setMsg({ text: `${p.name} is now ${AVAIL[availability].toLowerCase()}.${availability === "available" ? "" : " New students won't go to them."}` }); load(); }
    else if (r.data.error !== "outside_office") setMsg({ text: r.data.message ?? "That didn't save.", bad: true });
  }

  const people = data?.workload ?? [];
  const waitCols: Column<Waiting>[] = [
    { key: "name", label: "Student", name: true, render: (w) => <Link href={`/desk?student=${w.id}`}>{w.name}</Link>, title: (w) => w.name },
    { key: "course", label: "Course", render: (w) => w.course },
    { key: "lang", label: "Speaks", render: (w) => w.language },
    { key: "source", label: "Source", render: (w) => w.source },
    { key: "wait", label: "Waiting", render: (w) => waited(w.waitingSince, now) },
    { key: "sugg", label: "Suggested counsellor", render: (w) => w.suggestion ? `${w.suggestion.name}, ${w.suggestion.reason.replace(/^Speaks/, "speaks").replace(" students", "")}` : <span className="due">No one free speaks {w.language}</span>, title: (w) => w.suggestion?.reason },
    { key: "act", label: "", render: (w) => <button className="btn" onClick={() => openAssign(w)} aria-label={`Assign ${w.name}`}>Assign</button> },
  ];
  const workCols: Column<Person>[] = [
    { key: "name", label: "Counsellor", name: true, render: (p) => <span className="font-medium">{p.name}{p.availability !== "available" && <span className="due" style={{ fontWeight: 400 }}>, {AVAIL[p.availability].toLowerCase()}</span>}</span>, title: (p) => p.name },
    { key: "lang", label: "Languages", render: (p) => p.languages.join(", ") },
    { key: "open", label: "Open students", align: "right", render: (p) => <span className={p.open >= 25 ? "due" : undefined}>{p.open}</span> },
    { key: "late", label: "Late replies", align: "right", render: (p) => p.late ? <span className="late num">{p.late}</span> : 0 },
    { key: "fu", label: "Follow-ups today", align: "right", render: (p) => p.followUpsToday },
    { key: "usual", label: "Usual first reply", align: "right", render: (p) => p.usualFirstReply === null ? <span className="soft">None yet</span> : fmtDuration(p.usualFirstReply) },
    { key: "enr", label: "Enrolled", align: "right", render: (p) => p.enrolled },
    { key: "act", label: "", render: (p) => <button className="btn" onClick={() => openReassign(p)} aria-label={`Reassign a student from ${p.name}`}>Reassign</button> },
  ];

  const title = data?.team?.name ?? (me.role === "manager" ? "All teams" : me.teamName ?? "Team");

  return (
    <div className="pane page flex-1">
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>{title}</h1>
        <span className="soft num">{data ? `${people.length} counsellor${people.length === 1 ? "" : "s"}` : ""}</span>
        {me.role === "manager" && (
          <select className="select right" aria-label="Team" value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {data?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>
      {msg && <p className={"msg " + (msg.bad ? "late" : "soft")} role="status">{msg.text}</p>}
      <div className="scroll">
      <div className="sub"><h2>Waiting to be assigned</h2><span className="soft num">{data ? data.unassigned.length : ""}</span></div>
      <DataTable caption="Waiting to be assigned" columns={waitCols} rows={data ? data.unassigned : error ? [] : null} rowKey={(w) => w.id} error={error} onRetry={load} placeholderRows={2}
        empty={<span className="soft">No one is waiting. New enquiries are assigned on their own; they wait here only when no free counsellor speaks the language.</span>} />
      <div className="sub"><h2>Workload</h2></div>
      <DataTable caption="Workload per counsellor" columns={workCols} rows={data ? people : error ? [] : null} rowKey={(p) => p.id} placeholderRows={3}
        empty={<span className="soft">No counsellors in this team yet.</span>} />
      <div className="two" style={{ borderTop: "1px solid var(--color-line)", marginTop: 24 }}>
        <div>
          <div className="sub"><h2>Alerts</h2><span className="soft">Last 7 days</span></div>
          {data && data.alerts.length === 0 && <p className="al soft">No alerts. Sign-ins outside the office and bulk opening show here.</p>}
          {data?.alerts.map((a) => (
            <div key={a.id} className="al">
              <b className={a.severity === "critical" ? "late" : "due"}>{ALERT_TITLE[a.kind] ?? a.kind.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}</b>
              <p className="soft">{a.detail} <span className="num">{fmtWhen(new Date(a.at))}</span></p>
            </div>
          ))}
        </div>
        <div>
          <div className="sub"><h2>Availability</h2></div>
          <p className="soft text-sm" style={{ padding: "0 24px 8px" }}>No new students go to anyone on break or on leave.</p>
          {people.map((p) => (
            <div key={p.id} className="al flex items-center gap-2">
              <span className="flex-1">{p.name}</span>
              <select className="select" aria-label={`Availability of ${p.name}`} value={p.availability} onChange={(e) => setAvail(p, e.target.value)}>
                {Object.entries(AVAIL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
          ))}
        </div>
      </div>
      </div>

      <dialog ref={assignRef} className="dlg" aria-labelledby="as-h">
        <form onSubmit={doAssign}>
          <h2 id="as-h">Assign {assigning?.name}</h2>
          <p className="soft text-sm mb-3">{assigning ? `${assigning.course}, speaks ${assigning.language}.` : ""}</p>
          <label className="block font-medium mb-1" htmlFor="as-to">Counsellor</label>
          <select id="as-to" className="select" value={assignTo} onChange={(e) => setAssignTo(e.target.value)} required>
            <option value="">Pick a counsellor</option>
            {people.filter((p) => p.availability === "available").map((p) => (
              <option key={p.id} value={p.id}>{p.name}, {p.languages.join(" and ")}, {p.open} open{assigning?.suggestion?.id === p.id ? " (suggested)" : ""}</option>
            ))}
          </select>
          {dlgErr && <p className="late mt-2" role="alert">{dlgErr}</p>}
          <div className="acts">
            <button type="button" className="btn" onClick={() => assignRef.current?.close()}>Cancel</button>
            <button className="btn btn-p" disabled={busy || !assignTo}>Assign</button>
          </div>
        </form>
      </dialog>

      <dialog ref={reRef} className="dlg" aria-labelledby="re-h">
        <form onSubmit={doReassign}>
          <h2 id="re-h">Reassign from {from?.name}</h2>
          <label className="block font-medium mb-1" htmlFor="re-s">Student</label>
          <select id="re-s" className="select" value={reStudent} onChange={(e) => setReStudent(e.target.value)} required disabled={!fromStudents}>
            <option value="">{fromStudents ? (fromStudents.length ? "Pick a student" : "No open students") : "Loading their students"}</option>
            {fromStudents?.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.course}</option>)}
          </select>
          {reStudent && fromStudents && <p className="soft text-sm mt-1"><StageMark stage={fromStudents.find((s) => s.id === reStudent)?.stage ?? "new"} /></p>}
          <label className="block font-medium mb-1 mt-3" htmlFor="re-to">Move to</label>
          <select id="re-to" className="select" value={reTo} onChange={(e) => setReTo(e.target.value)} required>
            <option value="">Pick a counsellor</option>
            {people.filter((p) => p.id !== from?.id && p.availability === "available").map((p) => <option key={p.id} value={p.id}>{p.name}, {p.open} open</option>)}
          </select>
          <label className="block font-medium mb-1 mt-3" htmlFor="re-why">Reason</label>
          <textarea id="re-why" value={reWhy} onChange={(e) => setReWhy(e.target.value)} maxLength={200} required minLength={3} placeholder="For example: Priya is on leave until Monday" />
          <p className="soft text-sm mt-1">Open follow-ups move too. {from?.name} stays in the history.</p>
          {dlgErr && <p className="late mt-2" role="alert">{dlgErr}</p>}
          <div className="acts">
            <button type="button" className="btn" onClick={() => reRef.current?.close()}>Cancel</button>
            <button className="btn btn-p" disabled={busy || !reStudent || !reTo || reWhy.trim().length < 3}>Reassign</button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
