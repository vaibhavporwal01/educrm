"use client";
import "./leads.css";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { StageMark } from "./icons";
import { dayLabel, fmtTime24, fmtWhen, STAGE_LABEL } from "@/lib/time";

const STAGES = ["new", "contacted", "counselling", "applied", "enrolled"] as const;
type Stage = (typeof STAGES)[number];
const LOST_REASONS = ["Fee too high", "Chose another college", "Not eligible", "Location", "No response", "Not interested"];

type Card = {
  id: string; name: string; course: string; lastExam: string | null; nextStep: string | null; nextStepAt: string | null;
  replyDueAt: string | null; since: string | null; counsellor?: string | null;
};
type Column = { total: number; cards: Card[] } | { error: string } | null;
type History = {
  student: { id: string; name: string; stage: string; lostReason: string | null; owner: string | null };
  stages: { from: string | null; to: string; reason: string | null; at: string; by: string | null }[];
  owners: { from: string | null; to: string | null; by: string | null; reason: string; at: string }[];
};
type Meta = { counsellors: { id: string; name: string }[] };

function when(c: Card, now: number) {
  if (c.replyDueAt) {
    const mins = Math.round((new Date(c.replyDueAt).getTime() - now) / 60000);
    if (mins < 0) { const m = -mins; return <span className="late num text-sm">{m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`} late</span>; }
    return <span className="due num text-sm">{mins} min left</span>;
  }
  if (c.nextStepAt) {
    const d = new Date(c.nextStepAt);
    const l = dayLabel(d);
    return <span className={(d.getTime() < now ? "late" : "soft") + " num text-sm"}>{l === "Today" ? fmtTime24(d) : l}</span>;
  }
  if (c.since) {
    const days = Math.floor((now - new Date(c.since).getTime()) / 86400000);
    return <span className="soft num text-sm">{days < 1 ? "Today" : `${days} day${days === 1 ? "" : "s"}`}</span>;
  }
  return null;
}

export function Pipeline() {
  const { me } = useOffice();
  const [cols, setCols] = useState<Record<Stage, Column>>({ new: null, contacted: null, counselling: null, applied: null, enrolled: null });
  const [lost, setLost] = useState<number | null>(null);
  const [owner, setOwner] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [hist, setHist] = useState<History | { error: string } | null>(null);
  const [drag, setDrag] = useState<{ id: string; from: Stage } | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveTo, setMoveTo] = useState("");
  const [reason, setReason] = useState("");
  const now = Date.now();

  const loadCol = useCallback(async (stage: Stage) => {
    const q = new URLSearchParams({ stage });
    if (owner) q.set("owner", owner);
    const r = await officeFetch<{ total: number; cards: Card[]; lostThisMonth: number }>(`/api/office/pipeline?${q}`);
    if (r.ok) { setCols((c) => ({ ...c, [stage]: { total: r.data.total, cards: r.data.cards } })); setLost(r.data.lostThisMonth); }
    else if (r.data.error !== "outside_office") setCols((c) => ({ ...c, [stage]: { error: r.data.message ?? "This column didn't load." } }));
  }, [owner]);

  const loadAll = useCallback(() => { STAGES.forEach((s) => loadCol(s)); }, [loadCol]);
  useEffect(() => { setCols({ new: null, contacted: null, counselling: null, applied: null, enrolled: null }); loadAll(); }, [loadAll]);
  useEffect(() => { if (me.role !== "counsellor") officeFetch<Meta>("/api/office/meta").then((r) => r.ok && setMeta(r.data)); }, [me.role]);

  const loadHist = useCallback(async (id: string) => {
    setHist(null);
    const r = await officeFetch<History>(`/api/office/pipeline/history?student=${id}`);
    if (r.ok) setHist(r.data); else if (r.data.error !== "outside_office") setHist({ error: r.data.message ?? "History didn't load." });
  }, []);

  function open(id: string) { setSel(id); setMoveTo(""); setReason(""); loadHist(id); }

  async function move(id: string, from: string, to: string, lostReason?: string) {
    if (from === to) return;
    setBusy(true); setMsg(null);
    try {
      const r = await officeFetch<{ ok: boolean }>("/api/office/pipeline/move", { method: "POST", body: { studentId: id, to, ...(lostReason ? { reason: lostReason } : {}) } });
      if (r.ok) {
        setMsg({ text: to === "lost" ? `Marked as lost: ${lostReason}.` : `Moved to ${STAGE_LABEL[to]}.` });
        if ((STAGES as readonly string[]).includes(from)) loadCol(from as Stage);
        if ((STAGES as readonly string[]).includes(to)) loadCol(to as Stage);
        if (to === "lost") setLost((n) => (n ?? 0) + 1);
        if (sel === id) loadHist(id);
        setMoveTo(""); setReason("");
      } else if (r.data.error !== "outside_office") setMsg({ text: r.data.message ?? "The move didn't save. Try again.", bad: true });
    } finally { setBusy(false); }
  }

  const selCard = sel ? STAGES.flatMap((s) => { const c = cols[s]; return c && "cards" in c ? c.cards.map((k) => ({ ...k, stage: s })) : []; }).find((k) => k.id === sel) : undefined;
  const h = hist && "student" in hist ? hist : null;
  const curStage = h?.student.stage ?? selCard?.stage ?? "";

  return (
    <div className="pane page flex-1">
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Pipeline</h1>
        {me.role !== "counsellor" && (
          <select className="select" aria-label="Counsellor" value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">All counsellors</option>
            {meta?.counsellors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <span className="soft right num">{lost === null ? "" : `${lost} lost this month`}</span>
      </div>
      {msg && <p className={"msg " + (msg.bad ? "late" : "soft")} role="status">{msg.text}</p>}
      <div className="kan" aria-label="Pipeline stages">
        {STAGES.map((stage) => {
          const col = cols[stage];
          return (
            <section key={stage} aria-label={STAGE_LABEL[stage]} className={over === stage ? "over" : undefined}
              onDragOver={(e) => { if (drag && drag.from !== stage) { e.preventDefault(); setOver(stage); } }}
              onDragLeave={() => setOver((o) => (o === stage ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); if (drag) move(drag.id, drag.from, stage); setDrag(null); }}>
              <h2>{STAGE_LABEL[stage]}<span className="soft num">{col && "total" in col ? col.total : ""}</span></h2>
              {col === null && [0, 1, 2].map((i) => <div key={i} className="k" aria-hidden><span className="ph" style={{ width: 120 }} /><span className="ph mt-2" style={{ width: 160 }} /></div>)}
              {col && "error" in col && <div className="colmore"><span className="late">{col.error}</span> <button className="underline" onClick={() => loadCol(stage)}>Try again</button></div>}
              {col && "cards" in col && col.cards.length === 0 && <p className="colmore">No students here. Drag a card in to move it.</p>}
              {col && "cards" in col && col.cards.map((c) => (
                <button key={c.id} className="k" draggable aria-current={sel === c.id ? "true" : undefined}
                  onDragStart={() => setDrag({ id: c.id, from: stage })} onDragEnd={() => { setDrag(null); setOver(null); }}
                  onClick={() => open(c.id)}>
                  <span className="r1"><b>{c.name}</b>{when(c, now)}</span>
                  <p className="soft">{c.course}{c.lastExam ? `, ${c.lastExam}` : ""}</p>
                  <p style={{ marginTop: 4 }}>{c.nextStep ?? <span className="soft">No next step</span>}</p>
                  {c.counsellor !== undefined && <p className="soft">{c.counsellor ?? "Not assigned"}</p>}
                </button>
              ))}
              {col && "cards" in col && col.total > col.cards.length && <p className="colmore num">Showing {col.cards.length} of {col.total}, most urgent first. Use Students to find the rest.</p>}
            </section>
          );
        })}
      </div>

      {sel && (
        <aside className="side" aria-label="Student stage">
          <div className="head">
            <h2>{h?.student.name ?? selCard?.name ?? "Student"}</h2>
            <button className="btn right" onClick={() => { setSel(null); setHist(null); }} aria-label="Close"><X className="ico" aria-hidden /></button>
          </div>
          <div className="body">
            <div className="sec">
              <p className="mb-2">{curStage ? <StageMark stage={curStage} /> : <span className="ph" style={{ width: 100 }} />}{h?.student.lostReason ? <span className="soft">, {h.student.lostReason}</span> : null}</p>
              {h && <p className="soft text-sm">Counsellor: {h.student.owner ?? "Not assigned"}</p>}
              <div className="flex gap-2 mt-3 flex-wrap">
                <select className="select" aria-label="Move to stage" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
                  <option value="">Move to stage</option>
                  {STAGES.filter((s) => s !== curStage).map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                </select>
                <button className="btn" disabled={!moveTo || busy} onClick={() => move(sel, curStage, moveTo)}>Move</button>
              </div>
              {curStage !== "lost" && (
                <div className="flex gap-2 mt-2 flex-wrap">
                  <select className="select" aria-label="Reason for lost" value={reason} onChange={(e) => setReason(e.target.value)}>
                    <option value="">Reason for lost</option>
                    {LOST_REASONS.map((r) => <option key={r}>{r}</option>)}
                  </select>
                  <button className="btn" disabled={!reason || busy} onClick={() => move(sel, curStage, "lost", reason)}>Mark as lost</button>
                </div>
              )}
              <p className="mt-3"><Link className="underline" href={`/desk?student=${sel}`}>Open on my desk</Link></p>
            </div>
            <div className="sec">
              <h2>Stage history</h2>
              {hist === null && <span className="ph" style={{ width: 180 }} />}
              {hist && "error" in hist && <p className="late">{hist.error}</p>}
              {h && h.stages.length === 0 && <p className="soft">No stage changes yet.</p>}
              {h && h.stages.length > 0 && (
                <div className="hist">
                  {h.stages.map((s, i) => (
                    <div key={i} style={{ display: "contents" }}>
                      <span>{s.from ? `${STAGE_LABEL[s.from] ?? s.from} to ${STAGE_LABEL[s.to] ?? s.to}` : `Started as ${STAGE_LABEL[s.to] ?? s.to}`}</span>
                      <span className="soft num">{fmtWhen(new Date(s.at))}</span>
                      <span className="why">{[s.by, s.reason].filter(Boolean).join(". ") || "Recorded by EduCRM"}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {h && h.owners.length > 0 && (
              <div className="sec">
                <h2>Counsellor changes</h2>
                <div className="hist">
                  {h.owners.map((o, i) => (
                    <div key={i} style={{ display: "contents" }}>
                      <span>{o.from ?? "Not assigned"} to {o.to ?? "Not assigned"}</span>
                      <span className="soft num">{fmtWhen(new Date(o.at))}</span>
                      <span className="why">{[o.by, o.reason].filter(Boolean).join(". ")}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
