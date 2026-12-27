"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Lock, Phone, Video, PanelRight } from "lucide-react";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { ChannelIcon } from "./icons";
import { containsContact, OUTBOUND_BLOCK_MESSAGE, splitSealed } from "@/lib/seal";
import { CHANNEL_LABEL, dayLabel, fmtDate, fmtTime12, fmtTime24, fmtWhen, istDayKey, STAGES, STAGE_LABEL } from "@/lib/time";

type QueueItem = { studentId: string; name: string; kind: "late" | "reply" | "call" | "new" | "later"; dueAt: string | null; reason: string };
type Ev = { id: string; channel: string; direction: string; body: string; at: string; author: string | null; meta: Record<string, unknown> };
type Record_ = {
  viewId: string;
  student: { id: string; name: string; course: string; language: string; city: string | null; source: string; interest: string | null; stage: string; owner: string | null; nextStep: string | null; nextStepAt: string | null; lostReason: string | null; consentStatus: string; under18: boolean; guardianRelation: string | null; lastExam: string | null; intake: string | null; bestTime: string | null; replyDueAt: string | null };
  contacts: { id: string; kind: string; label: string; masked: string; bad: boolean }[];
  timeline: Ev[];
  followUps: { id: string; due_at: string; what: string; channel: string }[];
  documents: { name: string; status: string }[];
  openedBy: { who: string; at: string }[];
};

function queueLabel(it: QueueItem, now: number): { text: string; cls: string } {
  const due = it.dueAt ? new Date(it.dueAt) : null;
  const mins = due ? Math.round((due.getTime() - now) / 60000) : 0;
  const span = (m: number) => (m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h` : `${Math.floor(m / 1440)} d`);
  switch (it.kind) {
    case "late": return { text: `${span(Math.max(1, -mins))} late`, cls: "late num" };
    case "reply": return { text: `Reply in ${Math.max(1, mins)} min`, cls: "due num" };
    case "call": return due && due.getTime() < now ? { text: "Call overdue", cls: "late num" } : { text: `Call at ${fmtTime12(due!)}`, cls: "due num" };
    case "new": return { text: "New today", cls: "soft" };
    default: return due && due.getTime() < now ? { text: "Overdue", cls: "late num" } : { text: due ? dayLabel(due) : "", cls: "soft num" };
  }
}

export function Desk() {
  const office = useOffice();
  const router = useRouter();
  const params = useSearchParams();
  const selected = params.get("student");
  const [queue, setQueue] = useState<QueueItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [qError, setQError] = useState<string | null>(null);
  const [rec, setRec] = useState<Record_ | null>(null);
  const [recState, setRecState] = useState<"idle" | "loading" | "missing" | "error">("idle");
  const [now, setNow] = useState(() => Date.now());
  const [showDet, setShowDet] = useState(false);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);

  const loadQueue = useCallback(async () => {
    const r = await officeFetch<{ items: QueueItem[]; total: number }>("/api/office/queue");
    if (r.ok) { setQueue(r.data.items); setTotal(r.data.total); setQError(null); }
    else if (r.data.error !== "outside_office") setQError(r.data.message ?? "The queue didn't load.");
  }, []);
  useEffect(() => { loadQueue(); }, [loadQueue]);

  // Open the first item when nothing is picked (desktop), so the desk is never blank.
  useEffect(() => {
    if (!selected && queue && queue.length && window.matchMedia("(min-width: 761px)").matches) router.replace(`/desk?student=${queue[0].studentId}`);
  }, [selected, queue, router]);

  useEffect(() => {
    if (!selected) { setRec(null); setRecState("idle"); return; }
    let live = true;
    setRecState("loading");
    officeFetch<Record_>(`/api/office/students/${encodeURIComponent(selected)}`).then((r) => {
      if (!live) return;
      if (r.ok) { setRec(r.data); setRecState("idle"); }
      else { setRec(null); setRecState(r.status === 404 ? "missing" : "error"); }
    });
    return () => { live = false; };
  }, [selected]);

  const open = (id: string) => { setShowDet(false); router.push(`/desk?student=${id}`); };

  return (
    <div className={"desk" + (selected ? "" : " pick") + (showDet ? " showdet" : "")}>
      <section className="pane list" aria-label="Queue">
        <div className="head"><h1>My desk</h1>{queue && <span className="soft num" style={{ marginLeft: "auto" }}>{total} need you</span>}</div>
        <div className="overflow-auto flex-1">
          {!queue && !qError && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="q" aria-hidden><span className="ph" style={{ width: 110 + (i % 3) * 30 }} /><span className="ph mt-2" style={{ width: 210 }} /></div>)}
          {qError && <div className="p-4"><p className="late">{qError}</p><button className="btn mt-2" onClick={loadQueue}>Try again</button></div>}
          {queue && queue.length === 0 && <p className="p-4 soft">No one is waiting. New enquiries appear here.</p>}
          {queue?.map((it) => {
            const l = queueLabel(it, now);
            return (
              <button key={it.studentId} className="q" aria-current={selected === it.studentId ? "true" : undefined} onClick={() => open(it.studentId)}>
                <div className="row1"><b>{it.name}</b><span className={l.cls}>{l.text}</span></div>
                <p className="soft">{it.reason}</p>
              </button>
            );
          })}
        </div>
      </section>

      <section className="pane main" aria-label="Timeline">
        {recState === "loading" && <div aria-busy="true"><div className="head"><span className="ph" style={{ width: 180 }} /></div><div className="p-6 space-y-6">{[0, 1, 2].map((i) => <div key={i}><span className="ph" style={{ width: 140 }} /><span className="ph mt-2" style={{ width: 360 }} /></div>)}</div></div>}
        {recState === "missing" && <Empty title="Not found" text="This record doesn't exist or isn't yours. Pick someone from the queue." />}
        {recState === "error" && <Empty title="This record didn't load" text="Try again in a moment." />}
        {recState === "idle" && !rec && <Empty title="Pick a student" text="Choose someone from the queue to see their timeline." />}
        {recState === "idle" && rec && <Timeline rec={rec} me={office.me.name} now={now} onBack={() => router.push("/desk")} onDetails={() => setShowDet((v) => !v)} />}
      </section>

      <aside className="pane det" aria-label="Details">
        {rec && recState === "idle" && <Details rec={rec} />}
      </aside>
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return <div className="p-6"><h2 className="text-[16px]">{title}</h2><p className="soft mt-1">{text}</p></div>;
}

function Body({ text }: { text: string }) {
  return (
    <p>
      {splitSealed(text).map((p, i) => "sealed" in p
        ? <span key={i} className="seal" title="Saved to the record. Nobody here can see it."><Lock aria-hidden />{p.sealed === "phone" ? "number sealed" : "email sealed"}</span>
        : <span key={i}>{p.text}</span>)}
    </p>
  );
}

function evTitle(e: Ev, studentFirst: string): React.ReactNode {
  const ch = CHANNEL_LABEL[e.channel] ?? e.channel;
  const dur = typeof e.meta.duration_sec === "number" ? Math.max(1, Math.round((e.meta.duration_sec as number) / 60)) : null;
  if (e.channel === "note") return <>Internal note <span>by {e.author ?? "staff"}, not sent to the student</span></>;
  if (e.channel === "call" && e.meta.missed) return <>Missed call <span>from {studentFirst}</span></>;
  if ((e.channel === "call" || e.channel === "video") && dur !== null && e.meta.outcome && e.meta.outcome !== "Connected") return <>{ch} <span>{String(e.meta.outcome).toLowerCase()}</span></>;
  if ((e.channel === "call" || e.channel === "video") && dur) return <>{ch} <span>lasted {dur} min</span></>;
  if (e.channel === "walkin") return <>Walk-in <span>at {String(e.meta.where ?? "front desk")}{e.meta.with ? `, with ${e.meta.with}` : ""}</span></>;
  if (e.channel === "form") return <>Web form <span>from {studentFirst}</span></>;
  return <>{ch} <span>from {e.direction === "out" ? e.author ?? "staff" : studentFirst}</span></>;
}

function Timeline({ rec, me, now, onBack, onDetails }: { rec: Record_; me: string; now: number; onBack: () => void; onDetails: () => void }) {
  const s = rec.student;
  const first = s.name.split(" ")[0];
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: Ev[] }[] = [];
    for (const e of rec.timeline) {
      const d = new Date(e.at);
      const k = istDayKey(d);
      if (!out.length || out[out.length - 1].key !== k) out.push({ key: k, label: dayLabel(d), items: [] });
      out[out.length - 1].items.push(e);
    }
    return out;
  }, [rec.timeline]);
  const stamp = `${me}, ${fmtDate(new Date(now))} ${fmtTime24(new Date(now))}`;

  return (
    <>
      <div className="head">
        <button className="backbtn btn" style={{ padding: "0 8px" }} onClick={onBack} aria-label="Back to the queue"><ArrowLeft className="ico" aria-hidden /></button>
        <h1>{s.name}</h1><span className="soft whitespace-nowrap">{s.course}</span>
        <button className="btn" style={{ marginLeft: "auto" }} disabled title="Calls go through the gateway. Connected in the next build."><Phone className="ico" aria-hidden />Call</button>
        <button className="btn" disabled title="Video goes through the gateway. Connected in the next build."><Video className="ico" aria-hidden />Video</button>
        <button className="btn detbtn" onClick={onDetails} aria-label="Show details"><PanelRight className="ico" aria-hidden /></button>
      </div>
      <div className="tl">
        <div className="watermark" aria-hidden>
          {Array.from({ length: 24 }, (_, i) => <span key={i} style={{ left: `${(i % 4) * 26 - 4}%`, top: `${Math.floor(i / 4) * 17 + 4}%` }}>{stamp}</span>)}
        </div>
        <div className="relative" style={{ zIndex: 1 }}>
          {groups.length === 0 && <p className="soft p-4">No messages yet.</p>}
          {groups.map((g) => (
            <div key={g.key}>
              <div className="day">{g.label}</div>
              {g.items.map((e) => (
                <article key={e.id} className={"ev" + (e.direction === "out" ? " out" : "") + (e.channel === "note" ? " note" : "")}>
                  <time className="num" dateTime={e.at}>{fmtTime24(new Date(e.at))}</time>
                  <div className="ic"><ChannelIcon channel={e.channel} missed={!!e.meta.missed} /></div>
                  <div><h3>{evTitle(e, first)}</h3>{e.body && !(e.channel === "call" && e.meta.missed) && <Body text={e.body} />}</div>
                </article>
              ))}
            </div>
          ))}
        </div>
      </div>
      <Composer student={s.name} />
    </>
  );
}

function Composer({ student }: { student: string }) {
  const [ch, setCh] = useState("whatsapp");
  const [text, setText] = useState("");
  const blocked = containsContact(text);
  return (
    <div className="comp">
      <div className="chs" role="group" aria-label="Reply channel">
        {["whatsapp", "sms", "email", "webchat"].map((c) => <button key={c} aria-pressed={ch === c} onClick={() => setCh(c)}>{CHANNEL_LABEL[c]}</button>)}
      </div>
      <textarea aria-label={`Reply to ${student}`} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Write to ${student.split(" ")[0]}`} />
      {blocked && <p className="late text-sm mt-1" role="alert">{OUTBOUND_BLOCK_MESSAGE}</p>}
      <div className="act">
        <span className="soft text-sm">Sending through the gateway is connected in the next build.</span>
        <button className="btn btn-p" disabled title="Not connected yet">Send on {CHANNEL_LABEL[ch]}</button>
      </div>
    </div>
  );
}

function Details({ rec }: { rec: Record_ }) {
  const s = rec.student;
  const n = s.stage === "lost" ? 0 : STAGES.indexOf(s.stage as (typeof STAGES)[number]) + 1;
  const phones = rec.contacts.filter((c) => c.kind === "phone");
  const emails = rec.contacts.filter((c) => c.kind === "email");
  return (
    <>
      <div className="sec">
        <h2>Contact</h2>
        <dl>
          {phones.map((c) => <Fragment2 key={c.id} dt={c.label} dd={<span className="num">{c.masked}{c.bad ? " (wrong number)" : ""}</span>} />)}
          {emails.map((c) => <Fragment2 key={c.id} dt={c.label === "Email" ? "Email" : c.label} dd={c.masked} />)}
        </dl>
        <p className="soft text-sm mt-2">Calls and messages go through EduCRM. Nobody here can see the full number.</p>
      </div>
      <div className="sec">
        <h2>Counselling</h2>
        <div className="steps" aria-hidden>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= n ? "d" : ""} />)}</div>
        <p>{s.stage === "lost" ? `Lost: ${s.lostReason ?? "no reason"}` : `Stage ${n} of 5, ${STAGE_LABEL[s.stage].toLowerCase()}`}</p>
      </div>
      <div className="sec">
        <h2>Next step</h2>
        <p>{s.nextStep ?? "None set"}</p>
        {s.nextStepAt && <p className="soft text-sm num">{dayLabel(new Date(s.nextStepAt))}, {fmtTime12(new Date(s.nextStepAt))}</p>}
      </div>
      <div className="sec">
        <h2>About</h2>
        <dl>
          <Fragment2 dt="Source" dd={s.source} />
          <Fragment2 dt="Interest" dd={s.interest ? s.interest[0].toUpperCase() + s.interest.slice(1) : "Not set"} />
          <Fragment2 dt="Speaks" dd={s.language} />
          {s.city && <Fragment2 dt="City" dd={s.city} />}
          {s.lastExam && <Fragment2 dt="Last exam" dd={s.lastExam} />}
          {s.intake && <Fragment2 dt="Intake" dd={s.intake} />}
          {s.owner && <Fragment2 dt="Counsellor" dd={s.owner} />}
          <Fragment2 dt="Consent" dd={s.consentStatus === "given" ? "Agreed to contact" : "Contact stopped"} />
          {s.under18 && <Fragment2 dt="Under 18" dd={`Yes, ${s.guardianRelation ?? "parent"} agreed`} />}
        </dl>
      </div>
      {rec.documents.length > 0 && (
        <div className="sec">
          <h2>Documents</h2>
          <dl>{rec.documents.map((d) => <Fragment2 key={d.name} dt={d.status === "pending" ? "Pending" : d.status === "received" ? "Received" : "Checked"} dd={d.name} />)}</dl>
        </div>
      )}
      <div className="sec">
        <h2>Who opened this record</h2>
        <div className="log text-sm">{rec.openedBy.map((o, i) => <Fragment2b key={i} a={o.who} b={fmtWhen(new Date(o.at))} />)}</div>
        <p className="soft text-sm mt-2">{s.name.split(" ")[0]} can see this list too.</p>
      </div>
    </>
  );
}

function Fragment2({ dt, dd }: { dt: string; dd: React.ReactNode }) {
  return <><dt>{dt}</dt><dd className="min-w-0 truncate">{dd}</dd></>;
}
function Fragment2b({ a, b }: { a: string; b: string }) {
  return <><span>{a}</span><span className="soft num">{b}</span></>;
}
