"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Lock, Phone, Video, PanelRight, PhoneOff, PenLine } from "lucide-react";
import { officeFetch } from "@/lib/client/device";
import { useSlow, WakingNote } from "@/lib/client/wake";
import { useOffice } from "./OfficeShell";
import { ChannelIcon } from "./icons";
import { containsContact, OUTBOUND_BLOCK_MESSAGE, splitSealed } from "@/lib/seal";
import { CHANNEL_LABEL, dayLabel, fmtDate, fmtTime12, fmtTime24, fmtWhen, istDayKey, STAGES, STAGE_LABEL } from "@/lib/time";

type QueueItem = { studentId: string; name: string; kind: "late" | "reply" | "call" | "new" | "later"; dueAt: string | null; reason: string };
type Ev = { id: string; channel: string; direction: string; body: string; at: string; author: string | null; meta: Record<string, unknown> };
type Rules = { whatsappOpen: boolean; quiet: boolean; recentInbound: boolean; reviewerMode: boolean; consent: boolean };
type Call = { id: string; kind: "call" | "video"; state: "ringing" | "active" | "ended"; createdAt: string; answeredAt: string | null; endedAt: string | null; answered: boolean; needsOutcome: boolean };
type Template = { id: string; name: string; channel: string; language: string; preview: string };
type Record_ = {
  viewId: string;
  student: { id: string; name: string; course: string; language: string; city: string | null; source: string; interest: string | null; stage: string; owner: string | null; nextStep: string | null; nextStepAt: string | null; lostReason: string | null; consentStatus: string; under18: boolean; guardianRelation: string | null; lastExam: string | null; intake: string | null; bestTime: string | null; replyDueAt: string | null };
  contacts: { id: string; kind: string; label: string; masked: string; bad: boolean }[];
  timeline: Ev[];
  followUps: { id: string; due_at: string; what: string; channel: string }[];
  documents: { name: string; status: string }[];
  openedBy: { who: string; at: string }[];
  rules: Rules;
  templates: Template[];
  call: Call | null;
  sharedWith: { id: string; name: string }[];
};

const POLL_MS = 2500;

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

/** Runs fn every ms while the tab is visible. */
function usePoll(fn: () => void, ms: number, active: boolean) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    let t: ReturnType<typeof setInterval> | null = null;
    const start = () => { if (!t) t = setInterval(() => ref.current(), ms); };
    const stop = () => { if (t) { clearInterval(t); t = null; } };
    const onVis = () => { if (document.hidden) stop(); else { ref.current(); start(); } };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVis);
    return () => { stop(); document.removeEventListener("visibilitychange", onVis); };
  }, [ms, active]);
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
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());
  const [showDet, setShowDet] = useState(false);
  const polling = useRef(false);
  const slowQueue = useSlow(!queue && !qError);
  const slowRec = useSlow(recState === "loading");

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const loadQueue = useCallback(async (poll = false) => {
    const r = await officeFetch<{ items: QueueItem[]; total: number }>(`/api/office/queue${poll ? "?poll=1" : ""}`);
    if (r.ok) { setQueue(r.data.items); setTotal(r.data.total); setQError(null); }
    else if (!poll && r.data.error !== "outside_office" && r.data.error !== "waking") setQError(r.data.message ?? "The queue didn't load.");
  }, []);
  useEffect(() => { loadQueue(); }, [loadQueue]);
  usePoll(() => loadQueue(true), POLL_MS, true);

  useEffect(() => {
    if (!selected && queue && queue.length && window.matchMedia("(min-width: 761px)").matches) router.replace(`/desk?student=${queue[0].studentId}`);
  }, [selected, queue, router]);

  const openRecord = useCallback(async (id: string, quiet = false) => {
    if (!quiet) setRecState("loading");
    const r = await officeFetch<Record_>(`/api/office/students/${encodeURIComponent(id)}`);
    if (r.ok) { setRec(r.data); setRecState("idle"); }
    else if (!quiet) { setRec(null); setRecState(r.status === 404 ? "missing" : "error"); }
  }, []);

  useEffect(() => {
    if (!selected) { setRec(null); setRecState("idle"); return; }
    setFresh(new Set());
    openRecord(selected);
  }, [selected, openRecord]);

  // Live updates for the open record: needs the viewId, adds no register entry.
  const pollRecord = useCallback(async () => {
    if (!rec || polling.current) return;
    polling.current = true;
    try {
      const last = rec.timeline[rec.timeline.length - 1]?.at ?? new Date(Date.now() - 60000).toISOString();
      const r = await officeFetch<{ items: Ev[]; replyDueAt: string | null; stage: string; call: Call | null; rules: Rules }>(
        `/api/office/students/${rec.student.id}/updates?viewId=${rec.viewId}&after=${encodeURIComponent(last)}`);
      if (r.status === 410) { await openRecord(rec.student.id, true); return; }
      if (!r.ok) return;
      setRec((cur) => {
        if (!cur || cur.student.id !== rec.student.id) return cur;
        const have = new Set(cur.timeline.map((e) => e.id));
        const add = r.data.items.filter((e) => !have.has(e.id));
        if (add.length) setFresh((f) => new Set([...f, ...add.map((e) => e.id)]));
        return { ...cur, timeline: add.length ? [...cur.timeline, ...add] : cur.timeline, call: r.data.call, rules: r.data.rules,
          student: { ...cur.student, replyDueAt: r.data.replyDueAt, stage: r.data.stage } };
      });
    } finally { polling.current = false; }
  }, [rec, openRecord]);
  usePoll(pollRecord, POLL_MS, !!rec);

  const open = (id: string) => { setShowDet(false); router.push(`/desk?student=${id}`); };
  const afterAction = () => { pollRecord(); loadQueue(true); };

  return (
    <div className={"desk" + (selected ? "" : " pick") + (showDet ? " showdet" : "")}>
      <section className="pane list" aria-label="Queue">
        <div className="head"><h1>My desk</h1>{queue && <span className="soft num" style={{ marginLeft: "auto" }}>{total} need you</span>}</div>
        <div className="overflow-auto flex-1">
          {slowQueue && <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--color-line)" }}><WakingNote show /></div>}
          {!queue && !qError && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="q" aria-hidden><span className="ph" style={{ width: 110 + (i % 3) * 30 }} /><span className="ph mt-2" style={{ width: 210 }} /></div>)}
          {qError && <div className="p-4"><p className="late">{qError}</p><button className="btn mt-2" onClick={() => loadQueue()}>Try again</button></div>}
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
        {recState === "loading" && <div aria-busy="true"><div className="head"><span className="ph" style={{ width: 180 }} /></div><div className="p-6 space-y-6">{slowRec && <WakingNote show />}{[0, 1, 2].map((i) => <div key={i}><span className="ph" style={{ width: 140 }} /><span className="ph mt-2" style={{ width: 360 }} /></div>)}</div></div>}
        {recState === "missing" && <Empty title="Not found" text="This record doesn't exist or isn't yours. Pick someone from the queue." />}
        {recState === "error" && <Empty title="This record didn't load" text="Try again in a moment." />}
        {recState === "idle" && !rec && <Empty title="Pick a student" text="Choose someone from the queue to see their timeline." />}
        {recState === "idle" && rec && (
          <Timeline rec={rec} fresh={fresh} me={office.me.name} now={now} onBack={() => router.push("/desk")} onDetails={() => setShowDet((v) => !v)} onChanged={afterAction}
            onCall={(c) => setRec((cur) => cur ? { ...cur, call: c } : cur)} />
        )}
      </section>

      <aside className="pane det" aria-label="Details">
        {rec && recState === "idle" && <Details rec={rec} patch={(fn) => setRec((cur) => (cur && cur.student.id === rec.student.id ? fn(cur) : cur))} refresh={afterAction} />}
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
  if (e.meta.event === "consent_withdrawn") return <>Contact stopped <span>by {studentFirst}, from the access receipt</span></>;
  if (e.channel === "note") return <>Internal note <span>by {e.author ?? "staff"}, not sent to the student</span></>;
  if ((e.channel === "call" || e.channel === "video") && e.meta.missed) return <>Missed {e.channel === "video" ? "video call" : "call"} <span>from {studentFirst}</span></>;
  if ((e.channel === "call" || e.channel === "video") && e.meta.outcome && e.meta.outcome !== "Connected") return <>{ch} <span>{String(e.meta.outcome).toLowerCase()}{e.author ? `, by ${e.author}` : ""}</span></>;
  if ((e.channel === "call" || e.channel === "video") && dur) return <>{ch} <span>lasted {dur} min</span></>;
  if (e.channel === "walkin") return <>Walk-in <span>at {String(e.meta.where ?? "front desk")}{e.meta.with ? `, with ${e.meta.with}` : ""}</span></>;
  if (e.channel === "form") return <>Web form <span>from {studentFirst}</span></>;
  const extra = e.meta.template ? `, template "${e.meta.template}"` : "";
  return <>{ch} <span>from {e.direction === "out" ? e.author ?? "staff" : studentFirst}{extra}</span></>;
}

function Timeline({ rec, fresh, me, now, onBack, onDetails, onChanged, onCall }: {
  rec: Record_; fresh: Set<string>; me: string; now: number; onBack: () => void; onDetails: () => void; onChanged: () => void; onCall: (c: Call | null) => void;
}) {
  const s = rec.student;
  const first = s.name.split(" ")[0];
  const endRef = useRef<HTMLDivElement>(null);
  const [callErr, setCallErr] = useState<string | null>(null);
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
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [rec.timeline.length, rec.student.id]);
  const stamp = `${me}, ${fmtDate(new Date(now))} ${fmtTime24(new Date(now))}`;
  const busyCall = rec.call && (rec.call.state !== "ended" || rec.call.needsOutcome);

  async function start(kind: "call" | "video") {
    setCallErr(null);
    const r = await officeFetch<{ call: Call; note: string | null }>(`/api/office/students/${s.id}/call`, { method: "POST", body: { kind } });
    if (r.ok) onCall(r.data.call); else if (r.data.message) setCallErr(r.data.message);
  }

  return (
    <>
      <div className="head">
        <button className="backbtn btn" style={{ padding: "0 8px" }} onClick={onBack} aria-label="Back to the queue"><ArrowLeft className="ico" aria-hidden /></button>
        <h1>{s.name}</h1><span className="soft whitespace-nowrap">{s.course}</span>
        <button className="btn" style={{ marginLeft: "auto" }} disabled={!!busyCall || !rec.rules.consent} onClick={() => start("call")}><Phone className="ico" aria-hidden />Call</button>
        <button className="btn" disabled={!!busyCall || !rec.rules.consent} onClick={() => start("video")}><Video className="ico" aria-hidden />Video</button>
        <button className="btn detbtn" onClick={onDetails} aria-label="Show details"><PanelRight className="ico" aria-hidden /></button>
      </div>
      {callErr && <p className="late text-sm px-4 py-2" role="alert" style={{ borderBottom: "1px solid var(--color-line)" }}>{callErr}</p>}
      {rec.call && (rec.call.state !== "ended" || rec.call.needsOutcome) && <CallBar call={rec.call} first={first} now={now} onDone={() => { onCall(null); onChanged(); }} onUpdate={onCall} />}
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
                <article key={e.id} className={"ev" + (e.direction === "out" ? " out" : "") + (e.channel === "note" ? " note" : "") + (fresh.has(e.id) ? " fresh" : "")}>
                  <time className="num" dateTime={e.at}>{fmtTime24(new Date(e.at))}</time>
                  <div className="ic"><ChannelIcon channel={e.channel} missed={!!e.meta.missed} /></div>
                  <div>
                    <h3>{evTitle(e, first)}</h3>
                    {e.body && !e.meta.missed && <Body text={e.body} />}
                    {!!e.meta.cancelled && <p className="soft text-sm">Cancelled: the student stopped all contact before it was sent.</p>}
                    {typeof e.meta.held_until === "string" && !e.meta.cancelled && new Date(e.meta.held_until).getTime() > now && <p className="due text-sm">Held for quiet hours. Sends at {fmtTime12(new Date(e.meta.held_until))}, {dayLabel(new Date(e.meta.held_until)).toLowerCase()}.</p>}
                    {typeof e.meta.note === "string" && <p className="soft text-sm">{e.meta.note}</p>}
                    {!!e.meta.shared_number && <SharedNumber ev={e} sharedWith={rec.sharedWith} onMoved={onChanged} />}
                    {!!e.meta.possible_duplicate && <p className="due text-sm">Possible duplicate. The phone and email match two records. Your lead has been told.</p>}
                  </div>
                </article>
              ))}
            </div>
          ))}
          <div ref={endRef} />
        </div>
      </div>
      <Composer rec={rec} onSent={onChanged} />
    </>
  );
}

function SharedNumber({ ev, sharedWith, onMoved }: { ev: Ev; sharedWith: { id: string; name: string }[]; onMoved: () => void }) {
  const [to, setTo] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  async function move() {
    const r = await officeFetch(`/api/office/interactions/${ev.id}/move`, { method: "POST", body: { toStudentId: to } });
    if (r.ok) { setMsg("Moved."); onMoved(); } else setMsg(r.data.message ?? "Couldn't move it.");
  }
  return (
    <div className="mt-1 text-sm">
      <span className="due">This number is shared.</span>
      {sharedWith.length > 0 && ev.direction === "in" && (
        <span className="inline-flex gap-2 items-center ml-2">
          <select className="select" aria-label="Move this message to" value={to} onChange={(e) => setTo(e.target.value)} style={{ height: 28 }}>
            <option value="">Move message to</option>
            {sharedWith.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button className="btn" style={{ height: 28 }} disabled={!to} onClick={move}>Move</button>
        </span>
      )}
      {msg && <span className="soft ml-2">{msg}</span>}
    </div>
  );
}

const OUTCOMES = ["Connected", "No answer", "Busy", "Switched off", "Wrong number", "Call later"] as const;

function CallBar({ call, first, now, onDone, onUpdate }: { call: Call; first: string; now: number; onDone: () => void; onUpdate: (c: Call) => void }) {
  const [outcome, setOutcome] = useState<string>("");
  const [note, setNote] = useState("");
  const [later, setLater] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const what = call.kind === "video" ? "Video call" : "Call";
  const secs = call.answeredAt ? Math.max(0, Math.floor(((call.endedAt ? new Date(call.endedAt).getTime() : now) - new Date(call.answeredAt).getTime()) / 1000)) : 0;
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;

  async function end() {
    const r = await officeFetch<{ call: Call }>(`/api/office/calls/${call.id}`, { method: "POST", body: { action: "end" } });
    if (r.ok) onUpdate(r.data.call);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const body: Record<string, unknown> = { action: "outcome", outcome, note };
      if (outcome === "Call later" && later) body.callLaterAt = new Date(later).toISOString();
      const r = await officeFetch(`/api/office/calls/${call.id}`, { method: "POST", body });
      if (r.ok) onDone(); else setErr(r.data.message ?? (r.data.error === "bad_request" ? "Pick an outcome and write a one-line note." : "Couldn't save. Try again."));
    } finally { setBusy(false); }
  }

  return (
    <div className="px-6 py-3" style={{ borderBottom: "1px solid var(--color-line)", background: "var(--color-wash)" }} role="status">
      {call.state === "ringing" && <div className="flex items-center gap-3"><span><b className="font-medium">{what}:</b> ringing {first}&apos;s phone through EduCRM. Simulated, no audio.</span><button className="btn" style={{ marginLeft: "auto" }} onClick={end}><PhoneOff className="ico" aria-hidden />Cancel</button></div>}
      {call.state === "active" && <div className="flex items-center gap-3"><span><b className="font-medium">{what} with {first}</b> <span className="num">{clock}</span>. Simulated, no audio.</span><button className="btn" style={{ marginLeft: "auto" }} onClick={end}><PhoneOff className="ico" aria-hidden />End</button></div>}
      {call.state === "ended" && call.needsOutcome && (
        <form onSubmit={save}>
          <p className="mb-2"><b className="font-medium">{what} ended</b>{call.answered ? <>, <span className="num">{clock}</span></> : ", not answered"}. How did it go?</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2" role="radiogroup" aria-label="Call outcome">
            {OUTCOMES.map((o) => (
              <label key={o} className="inline-flex items-center gap-1.5"><input type="radio" name="outcome" value={o} checked={outcome === o} onChange={() => setOutcome(o)} disabled={o === "Connected" && !call.answered} />{o}</label>
            ))}
          </div>
          {outcome === "Call later" && <label className="block mb-2 text-sm">Call back at <input className="select ml-2" type="datetime-local" value={later} onChange={(e) => setLater(e.target.value)} required /></label>}
          {(outcome === "No answer" || outcome === "Busy") && <p className="soft text-sm mb-2">A follow-up to try again in 2 hours will be added.</p>}
          {outcome === "Wrong number" && <p className="soft text-sm mb-2">The number will be marked as wrong. Nobody sees it either way.</p>}
          <div className="flex gap-2">
            <input className="input" style={{ height: 32 }} aria-label="One-line note" placeholder="One-line note, for example: wants a scholarship call on Monday" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
            <button className="btn btn-p" disabled={busy || !outcome || !note.trim()}>Save outcome</button>
          </div>
          {err && <p className="late text-sm mt-1" role="alert">{err}</p>}
        </form>
      )}
    </div>
  );
}

function Composer({ rec, onSent }: { rec: Record_; onSent: () => void }) {
  const s = rec.student;
  const [ch, setCh] = useState<"whatsapp" | "sms" | "email" | "webchat">("whatsapp");
  const [text, setText] = useState("");
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [ai, setAi] = useState<Assist | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  useEffect(() => { setText(""); setTemplateId(""); setMsg(null); setAi(null); }, [s.id]);
  useEffect(() => { setTemplateId(""); setMsg(null); }, [ch]);

  const templateOnly = ch === "sms" || (ch === "whatsapp" && !rec.rules.whatsappOpen);
  const templates = rec.templates.filter((t) => t.channel === ch).sort((a, b) => Number(b.language === s.language) - Number(a.language === s.language));
  const chosen = templates.find((t) => t.id === templateId);
  const blocked = !templateOnly && containsContact(text);
  const held = rec.rules.quiet && !rec.rules.recentInbound && !rec.rules.reviewerMode;
  const canSend = rec.rules.consent && !busy && !blocked && (templateOnly ? !!templateId : !!text.trim());

  async function draft() {
    setAiBusy(true); setMsg(null);
    try {
      const r = await officeFetch<Assist>(`/api/office/students/${s.id}/assist`, { method: "POST", body: {} });
      if (!r.ok) { setMsg({ text: r.data.message ?? "Couldn't draft a reply. Try again.", bad: true }); return; }
      setAi(r.data);
      if (r.data.draft && !templateOnly) setText(r.data.draft);
    } finally { setAiBusy(false); }
  }

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const body = templateOnly ? { channel: ch, templateId } : { channel: ch, text };
      const r = await officeFetch<{ heldUntil: string | null; note: string | null }>(`/api/office/students/${s.id}/send`, { method: "POST", body });
      if (r.ok) {
        setText(""); setTemplateId("");
        setMsg(r.data.heldUntil ? { text: `Held for quiet hours. It sends at ${fmtTime12(new Date(r.data.heldUntil))}.`, bad: false } : r.data.note ? { text: r.data.note, bad: false } : null);
        onSent();
      } else if (r.data.message) setMsg({ text: r.data.message, bad: true });
    } finally { setBusy(false); }
  }

  if (!rec.rules.consent) {
    return <div className="comp"><p className="late">{first(s.name)} stopped contact or never agreed to it. Nothing can be sent on any channel.</p></div>;
  }
  return (
    <div className="comp">
      <div className="chs" role="group" aria-label="Reply channel">
        {(["whatsapp", "sms", "email", "webchat"] as const).map((c) => <button key={c} aria-pressed={ch === c} onClick={() => setCh(c)}>{CHANNEL_LABEL[c]}</button>)}
      </div>
      {ai && <AssistPanel ai={ai} templateOnly={templateOnly} onClose={() => setAi(null)} />}
      {templateOnly ? (
        <div>
          <p className="due text-sm mb-1">{ch === "sms" ? "SMS uses registered templates only, as Indian telecom rules require." : "24 hours have passed. Pick a template."}</p>
          <select className="select w-full" aria-label="Template" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
            <option value="">Pick a template</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.language}</option>)}
          </select>
          {chosen && <p className="soft text-sm mt-1 whitespace-pre-wrap">{chosen.preview}</p>}
        </div>
      ) : (
        <>
          <textarea aria-label={`Reply to ${s.name}`} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Write to ${first(s.name)}`} maxLength={2000}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && canSend) send(); }} />
          {templates.length > 0 && (
            <select className="select mt-1" aria-label="Use a template" value={templateId} onChange={(e) => { setTemplateId(e.target.value); const t = templates.find((x) => x.id === e.target.value); if (t) setText(t.preview); }}>
              <option value="">Use a template</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}, {t.language}</option>)}
            </select>
          )}
        </>
      )}
      {blocked && <p className="late text-sm mt-1" role="alert">{OUTBOUND_BLOCK_MESSAGE}</p>}
      {msg && <p className={(msg.bad ? "late" : "soft") + " text-sm mt-1"} role="status">{msg.text}</p>}
      <div className="act">
        <button className="btn" onClick={draft} disabled={aiBusy}><PenLine className="ico" aria-hidden />{aiBusy ? "Drafting" : "Draft reply"}</button>
        <span className="soft text-sm">{ai?.draft && !templateOnly ? "Drafted from this timeline. Check before sending." : rec.rules.quiet && rec.rules.reviewerMode && !rec.rules.recentInbound ? "Quiet hours (9 PM to 9 AM). Allowed in reviewer mode." : "Sent through the gateway. Simulated provider."}</span>
        <button className="btn btn-p" disabled={!canSend} onClick={send}>{held ? "Send at 9:00 AM" : `Send on ${CHANNEL_LABEL[ch]}`}</button>
      </div>
    </div>
  );
}

const first = (n: string) => n.split(" ")[0];

type Assist = { summary: string; nextStep: string; draft: string; source: "ai" | "cache" | "rules"; reason: string | null };
const RULES_WHY: Record<string, string> = {
  no_key: "the AI isn't set up here", daily_cap: "today's AI limit is used up", error: "the AI didn't answer in time",
  unsafe_output: "the AI's draft had contact details in it", no_messages: "there is nothing to summarise yet",
};

function AssistPanel({ ai, templateOnly, onClose }: { ai: Assist; templateOnly: boolean; onClose: () => void }) {
  return (
    <div className="mb-2 px-3 py-2 text-sm" style={{ background: "var(--color-wash)", border: "1px solid var(--color-line)", borderRadius: 4 }} role="status">
      <div className="flex gap-2 items-start">
        <div className="flex-1 min-w-0">
          <p><b className="font-medium">Summary:</b> {ai.summary}</p>
          <p className="mt-0.5"><b className="font-medium">Next step:</b> {ai.nextStep}</p>
          {templateOnly && ai.draft && <p className="mt-0.5"><b className="font-medium">Draft reply:</b> {ai.draft}</p>}
          <p className="soft mt-1">
            {ai.source === "rules" ? `Written by simple rules because ${RULES_WHY[ai.reason ?? ""] ?? "the AI wasn't used"}.` : "Written by AI from this timeline, with names and numbers removed first."}
            {" "}Check it before you use it{templateOnly && ai.draft ? ". This channel needs a template, so copy what helps" : ""}.
          </p>
        </div>
        <button className="soft underline" onClick={onClose}>Hide</button>
      </div>
    </div>
  );
}

const FU_HOW: Record<string, string> = { call: "Call", whatsapp: "WhatsApp", sms: "SMS", email: "Email", video: "Video", walkin: "Visit" };
const DOC_STATUS: Record<string, string> = { pending: "Pending", received: "Received", checked: "Checked" };

/** A datetime-local value for a Date, in the browser's time zone. */
function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function Details({ rec, patch, refresh }: { rec: Record_; patch: (fn: (r: Record_) => Record_) => void; refresh: () => void }) {
  const s = rec.student;
  const n = s.stage === "lost" ? 0 : STAGES.indexOf(s.stage as (typeof STAGES)[number]) + 1;
  const phones = rec.contacts.filter((c) => c.kind === "phone");
  const emails = rec.contacts.filter((c) => c.kind === "email");
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [fu, setFu] = useState<{ open: boolean; what: string; at: string; how: string }>({ open: false, what: "", at: "", how: "call" });
  useEffect(() => { setErr(null); setNote(""); setFu({ open: false, what: "", at: "", how: "call" }); }, [s.id]);

  async function post(path: string, body: unknown) {
    setErr(null);
    const r = await officeFetch<{ id?: string }>(`/api/office/students/${s.id}/${path}`, { method: "POST", body });
    if (!r.ok) setErr(r.data.message ?? "That didn't save. Try again.");
    return r;
  }
  async function setInterest(v: string) {
    const interest = v || null;
    const r = await post("interest", { interest });
    if (r.ok) patch((x) => ({ ...x, student: { ...x.student, interest } }));
  }
  async function setDoc(name: string, status: string) {
    const r = await post("documents", { name, status });
    if (r.ok) patch((x) => ({ ...x, documents: x.documents.map((d) => (d.name === name ? { ...d, status } : d)) }));
  }
  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    const r = await post("note", { text: note.trim() });
    if (r.ok) { setNote(""); refresh(); }
  }
  async function addFu(e: React.FormEvent) {
    e.preventDefault();
    if (!fu.what.trim() || !fu.at) return;
    const due = new Date(fu.at);
    const r = await post("follow-ups", { what: fu.what.trim(), dueAt: due.toISOString(), channel: fu.how });
    if (r.ok && r.data.id) {
      const item = { id: r.data.id, due_at: due.toISOString(), what: fu.what.trim(), channel: fu.how };
      patch((x) => {
        const followUps = [...x.followUps, item].sort((a, b) => a.due_at.localeCompare(b.due_at));
        return { ...x, followUps, student: { ...x.student, nextStep: followUps[0].what, nextStepAt: followUps[0].due_at } };
      });
      setFu({ open: false, what: "", at: "", how: "call" });
    }
  }
  async function doneFu(id: string) {
    setErr(null);
    const r = await officeFetch(`/api/office/follow-ups/${id}`, { method: "POST", body: { action: "done" } });
    if (!r.ok) { setErr(r.data.message ?? "That didn't save."); return; }
    patch((x) => {
      const followUps = x.followUps.filter((f) => f.id !== id);
      return { ...x, followUps, student: { ...x.student, nextStep: followUps[0]?.what ?? null, nextStepAt: followUps[0]?.due_at ?? null } };
    });
  }

  return (
    <>
      <div className="sec">
        <h2>Contact</h2>
        <dl>
          {phones.map((c) => <Fragment2 key={c.id} dt={c.label} dd={<span className="num">{c.masked}{c.bad ? " (wrong number)" : ""}</span>} />)}
          {emails.map((c) => <Fragment2 key={c.id} dt={c.label === "Email" ? "Email" : c.label} dd={c.masked} />)}
        </dl>
        <p className="soft text-sm mt-2">Calls and messages go through EduCRM. Nobody here can see the full number.</p>
        {rec.sharedWith.length > 0 && <p className="due text-sm mt-1">A number here is shared with another student.</p>}
      </div>
      <div className="sec">
        <h2>Counselling</h2>
        <div className="steps" aria-hidden>{[1, 2, 3, 4, 5].map((k) => <i key={k} className={k <= n ? "d" : ""} />)}</div>
        <p>{s.stage === "lost" ? `Lost: ${s.lostReason ?? "no reason"}` : `Stage ${n} of 5, ${STAGE_LABEL[s.stage].toLowerCase()}`}</p>
      </div>
      <div className="sec">
        <h2>Follow-ups</h2>
        {rec.followUps.length === 0 && (s.nextStep ? <p>Next step: {s.nextStep}</p> : <p className="soft">None open</p>)}
        {rec.followUps.map((f) => (
          <label key={f.id} className="flex gap-2 items-start mb-1.5">
            <input type="checkbox" className="mt-1" onChange={() => doneFu(f.id)} aria-label={`Mark done: ${f.what}`} />
            <span className="min-w-0"><span className="block">{f.what}</span><span className="soft text-sm num">{dayLabel(new Date(f.due_at))}, {fmtTime12(new Date(f.due_at))}. {FU_HOW[f.channel] ?? f.channel}</span></span>
          </label>
        ))}
        {!fu.open ? (
          <button className="btn mt-1" style={{ height: 28 }} onClick={() => setFu({ ...fu, open: true, at: localInput(new Date(Date.now() + 2 * 3600000)) })}>Add follow-up</button>
        ) : (
          <form onSubmit={addFu} className="mt-1 space-y-1.5">
            <input className="input" style={{ height: 32 }} aria-label="What to do" placeholder="What to do" value={fu.what} onChange={(e) => setFu({ ...fu, what: e.target.value })} maxLength={160} />
            <div className="flex gap-1.5">
              <input className="input" style={{ height: 32, flex: 1, minWidth: 0 }} type="datetime-local" aria-label="When" value={fu.at} onChange={(e) => setFu({ ...fu, at: e.target.value })} />
              <select className="select" style={{ height: 32 }} aria-label="How" value={fu.how} onChange={(e) => setFu({ ...fu, how: e.target.value })}>
                {Object.entries(FU_HOW).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div className="flex gap-1.5"><button className="btn btn-p" style={{ height: 28 }} disabled={!fu.what.trim() || !fu.at}>Add</button><button type="button" className="btn" style={{ height: 28 }} onClick={() => setFu({ ...fu, open: false })}>Cancel</button></div>
          </form>
        )}
      </div>
      <div className="sec">
        <h2>Internal note</h2>
        <form onSubmit={addNote}>
          <textarea className="input" style={{ height: 56, padding: "6px 8px" }} aria-label="Internal note" placeholder="Only staff see this" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          <div className="flex items-center gap-2 mt-1"><button className="btn" style={{ height: 28 }} disabled={!note.trim()}>Add note</button><span className="soft text-sm">Not sent to the student.</span></div>
        </form>
      </div>
      <div className="sec">
        <h2>About</h2>
        <dl>
          <Fragment2 dt="Source" dd={s.source} />
          <dt>Interest</dt>
          <dd>
            <select className="select" style={{ height: 26, padding: "0 4px" }} aria-label="Interest" value={s.interest ?? ""} onChange={(e) => setInterest(e.target.value)}>
              <option value="">Not set</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
            </select>
          </dd>
          <Fragment2 dt="Speaks" dd={s.language} />
          {s.city && <Fragment2 dt="City" dd={s.city} />}
          {s.lastExam && <Fragment2 dt="Last exam" dd={s.lastExam} />}
          {s.intake && <Fragment2 dt="Intake" dd={s.intake} />}
          <Fragment2 dt="Counsellor" dd={s.owner ?? "Not assigned"} />
          <Fragment2 dt="Consent" dd={s.consentStatus === "given" ? "Agreed to contact" : "No contact"} />
          {s.under18 && <Fragment2 dt="Under 18" dd={`Yes, ${s.guardianRelation ?? "parent"} agreed`} />}
        </dl>
      </div>
      <div className="sec">
        <h2>Documents</h2>
        <p className="soft text-sm mb-1.5">A checklist only. No files are uploaded here.</p>
        <dl>
          {rec.documents.map((d) => (
            <Fragment key={d.name}>
              <dt className="min-w-0">{d.name}</dt>
              <dd>
                <select className="select" style={{ height: 26, padding: "0 4px" }} aria-label={`${d.name} status`} value={d.status} onChange={(e) => setDoc(d.name, e.target.value)}>
                  {Object.entries(DOC_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </dd>
            </Fragment>
          ))}
        </dl>
      </div>
      {err && <p className="late text-sm px-5 py-2" role="alert">{err}</p>}
      <div className="sec">
        <h2>Who opened this record</h2>
        <div className="log text-sm">{rec.openedBy.map((o, i) => <Fragment2b key={i} a={o.who} b={fmtWhen(new Date(o.at))} />)}</div>
        <p className="soft text-sm mt-2">{first(s.name)} can see this list too.</p>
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
