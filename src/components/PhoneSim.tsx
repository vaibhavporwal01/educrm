"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, Video, Smartphone } from "lucide-react";
import { wakeFetch } from "@/lib/client/device";
import { Unreachable, useRecover, useSlow, useWakeOnOpen, WakingNote } from "@/lib/client/wake";
import { splitSealed } from "@/lib/seal";
import { fmtTime24, dayLabel } from "@/lib/time";

type Persona = { key: string; name: string; note: string; hasEmail: boolean };
type Msg = { id: string; channel: string; direction: string; body: string; at: string; author: string | null; missed: boolean; duration: number | null; outcome: string | null };
type Call = { id: string; kind: "call" | "video"; state: "ringing" | "active"; from: string; answeredAt: string | null };
type App = "whatsapp" | "sms" | "email" | "call" | "video";
type NewStudent = { phone: string; name: string; token: string | null };

const APPS: { id: App; label: string }[] = [
  { id: "whatsapp", label: "WhatsApp" }, { id: "sms", label: "SMS" }, { id: "email", label: "Email" }, { id: "call", label: "Call" }, { id: "video", label: "Video" },
];
const NEW_KEY = "educrm-demo-new-student";

function loadNew(): NewStudent {
  try { const v = JSON.parse(localStorage.getItem(NEW_KEY) ?? "null"); if (v?.phone) return v; } catch {}
  const n: NewStudent = { phone: "00000" + String(10000 + Math.floor(Math.random() * 89999)), name: "", token: null };
  localStorage.setItem(NEW_KEY, JSON.stringify(n));
  return n;
}

function Text({ body }: { body: string }) {
  return <>{splitSealed(body).map((p, i) => "sealed" in p ? <span key={i} className="seal">{p.sealed === "phone" ? "number sealed" : "email sealed"}</span> : <span key={i}>{p.text}</span>)}</>;
}

export function PhoneSim() {
  useWakeOnOpen();
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [who, setWho] = useState<string>("aarav");
  const [app, setApp] = useState<App>("whatsapp");
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [down, setDown] = useState(false);
  const [ringingOut, setRingingOut] = useState(false);
  const [newS, setNewS] = useState<NewStudent | null>(null);
  const [reviewerMode, setReviewerMode] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [resetAsk, setResetAsk] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const endRef = useRef<HTMLDivElement>(null);
  const slow = useSlow(msgs === null && !down);

  useEffect(() => { setNewS(loadNew()); fetch("/api/phone/personas").then((r) => r.json()).then((d) => { setPersonas(d.personas ?? []); setReviewerMode(!!d.reviewerMode); }).catch(() => {}); }, []);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);

  const ident = useCallback((): Record<string, string | null> => {
    if (who !== "new") return { persona: who };
    return { token: newS?.token ?? null, phone: newS?.phone ?? null, name: newS?.name ?? null };
  }, [who, newS]);

  const load = useCallback(async () => {
    if (who === "new" && !newS?.token) { setMsgs([]); setCall(null); return; }
    const q = new URLSearchParams(Object.entries(ident()).filter(([, v]) => v) as [string, string][]);
    const r = await wakeFetch(`/api/phone/thread?${q}`);
    if (r.unreachable) { setDown(true); return; }
    setDown(false);
    if (r.ok) { setMsgs(r.data.messages); setCall(r.data.call); setStopped(!!r.data.contactStopped); }
    else if (r.status === 404 && who === "new") { const n = { ...loadNew(), token: null }; localStorage.setItem(NEW_KEY, JSON.stringify(n)); setNewS(n); setMsgs([]); }
  }, [who, newS, ident]);

  useEffect(() => { setMsgs(null); setStopped(false); setResetAsk(false); setResetMsg(null); load(); }, [who, load]);
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) load(); }, 2500);
    return () => clearInterval(t);
  }, [load]);
  useRecover(down, load);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs?.length, app]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || app === "call" || app === "video") return;
    if (who === "new" && !newS?.name.trim()) { setErr("Type a name for the new student first."); return; }
    setErr(null);
    const r = await wakeFetch("/api/phone/send", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ident(), channel: app, text }) });
    if (r.unreachable) { setDown(true); return; }
    if (!r.ok) { setErr(r.data.message ?? "The message didn't go through. Try again."); return; }
    setText("");
    if (who === "new" && r.data.token && newS) { const n = { ...newS, token: r.data.token }; localStorage.setItem(NEW_KEY, JSON.stringify(n)); setNewS(n); }
    load();
  }

  async function callAction(action: "answer" | "decline" | "end" | "missed", kind: "call" | "video" = call?.kind ?? "call") {
    await wakeFetch("/api/phone/call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...ident(), action, callId: call?.id, kind }) });
    load();
  }

  // Reviewer mode: put this persona back the way the demo started. The access register keeps every entry.
  async function reset() {
    setResetMsg(null);
    const r = await wakeFetch("/api/phone/reset", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ persona: who }) });
    setResetAsk(false);
    if (r.ok) { setResetMsg(`${persona?.name.split(" ")[0] ?? "This student"} is back to the start of the demo.`); setMsgs(null); load(); }
    else setResetMsg(r.data.message ?? "Reset didn't work. Try again.");
  }

  // The access receipt. In real use the link comes by SMS; here it opens in a new tab.
  async function openReceipt() {
    setErr(null);
    const tab = window.open("about:blank", "_blank");
    const r = await wakeFetch("/api/phone/receipt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ident()) });
    if (r.ok && r.data.url) { if (tab) tab.location.href = r.data.url; else window.location.href = r.data.url; }
    else { tab?.close(); setErr(r.data.message ?? "Couldn't open the receipt. Try again."); }
  }

  // Ringing the office: nobody picks up in the demo, so after a few seconds it is saved as a missed call through the gateway.
  async function dialOffice() {
    if (who === "new" && !newS?.token) { setErr("Send a message first so Northfield knows this number."); return; }
    setRingingOut(true);
    setTimeout(async () => { setRingingOut(false); await callAction("missed", "call"); }, 6000);
  }

  const persona = personas.find((p) => p.key === who);
  const shown = (msgs ?? []).filter((m) => m.channel === app);
  const secs = call?.answeredAt ? Math.max(0, Math.floor((now - new Date(call.answeredAt).getTime()) / 1000)) : 0;
  const canEmail = who === "new" || persona?.hasEmail;

  return (
    <div className="frame">
      <div className="demostrip"><Smartphone className="ico" aria-hidden /><span>Student phone. Demo tool with simulated WhatsApp, SMS, email, calls and video. Messages go through the real gateway.</span></div>
      <div className="phw">
        <div>
          <h2 className="text-[16px] mb-2">Act as</h2>
          {personas.map((p) => (
            <button key={p.key} className="q" style={{ padding: "10px 12px" }} aria-current={who === p.key ? "true" : undefined} onClick={() => { setWho(p.key); setErr(null); }}>
              <b>{p.name}</b><p className="soft text-sm">{p.note}</p>
            </button>
          ))}
          <button className="q" style={{ padding: "10px 12px" }} aria-current={who === "new" ? "true" : undefined} onClick={() => { setWho("new"); setErr(null); }}>
            <b>New student</b><p className="soft text-sm">Start from nothing</p>
          </button>
          {who === "new" && newS && (
            <div className="mt-3">
              <label className="block font-medium mb-1" htmlFor="nsname">Name</label>
              <input id="nsname" className="input" value={newS.name} disabled={!!newS.token} onChange={(e) => { const n = { ...newS, name: e.target.value }; setNewS(n); localStorage.setItem(NEW_KEY, JSON.stringify(n)); }} maxLength={60} />
              <p className="soft text-sm mt-1">Demo number ending {newS.phone.slice(-3)}. It can never be dialled.</p>
              {newS.token && <button className="soft text-sm underline mt-1" onClick={() => { localStorage.removeItem(NEW_KEY); setNewS(loadNew()); setMsgs([]); }}>Start another new student</button>}
            </div>
          )}
          {reviewerMode && who !== "new" && persona && (
            <div className="mt-3 mb-1">
              {!resetAsk ? (
                <button className="btn" onClick={() => setResetAsk(true)}>Reset this student</button>
              ) : (
                <div role="alertdialog" aria-label="Reset this student">
                  <p className="text-sm mb-2">Put {persona.name.split(" ")[0]} back the way the demo started? Messages, stage, counsellor, follow-ups and consent go back. The access register keeps every entry.</p>
                  <div className="flex gap-2"><button className="btn btn-p" onClick={reset}>Reset</button><button className="btn" onClick={() => setResetAsk(false)}>Keep</button></div>
                </div>
              )}
              {resetMsg && <p className="soft text-sm mt-1" role="status">{resetMsg}</p>}
              <p className="soft text-sm mt-1">For reviewers sharing this demo.</p>
            </div>
          )}
        </div>

        <div className="phone" aria-label="Simulated phone">
          <div className="ph-head flex items-start gap-2">
            <div className="flex-1 min-w-0"><b className="font-semibold">Northfield Admissions</b><p className="soft text-sm">{APPS.find((a) => a.id === app)?.label}, simulated</p></div>
            <button className="btn" style={{ height: 28, fontSize: 13 }} onClick={openReceipt}>Who opened my details</button>
          </div>
          {call && (
            <div className="ring" role="alertdialog" aria-label={call.state === "ringing" ? "Incoming call" : "On a call"}>
              {call.kind === "video" ? <Video style={{ width: 32, height: 32 }} aria-hidden /> : <Phone style={{ width: 32, height: 32 }} aria-hidden />}
              <p className="text-[16px] font-semibold">{call.state === "ringing" ? `Incoming ${call.kind === "video" ? "video call" : "call"}` : call.kind === "video" ? "Video call" : "On a call"}</p>
              <p>{call.from}</p>
              {call.state === "active" && <p className="num text-[28px]">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</p>}
              <p className="text-sm" style={{ opacity: 0.85 }}>Simulated, no audio. Your number stays hidden from the counsellor.</p>
              <div className="flex gap-3">
                {call.state === "ringing" && <button className="btn" onClick={() => callAction("answer")}><Phone className="ico" aria-hidden />Accept</button>}
                <button className="btn" style={{ color: "var(--color-red)" }} onClick={() => callAction(call.state === "ringing" ? "decline" : "end")}><PhoneOff className="ico" aria-hidden />{call.state === "ringing" ? "Decline" : "End"}</button>
              </div>
            </div>
          )}
          {stopped && (
            <div className="px-3.5 py-2 text-sm" style={{ background: "var(--color-wash)", borderBottom: "1px solid var(--color-line)" }} role="status">
              {persona?.name.split(" ")[0] ?? "This student"} stopped all contact from the access receipt. Northfield can&apos;t message or call.
              {reviewerMode && who !== "new" && <> <button className="underline" onClick={() => setResetAsk(true)}>Reset this student</button> to try it again.</>}
            </div>
          )}
          <div className="flex-1 overflow-auto p-3.5">
            {down && <Unreachable onRetry={load} />}
            {!down && msgs === null && <div aria-busy="true"><WakingNote show={slow} />{[0, 1, 2].map((i) => <div key={i} className={"m" + (i % 2 ? " u" : "")} style={{ width: 180 }}><span className="ph" /></div>)}</div>}
            {msgs && (app === "call" || app === "video") && (
              <>
                {shown.length === 0 && <p className="soft text-sm">No {app === "video" ? "video calls" : "calls"} yet.</p>}
                {shown.map((m) => (
                  <div key={m.id} className={"m" + (m.direction === "in" ? " u" : "")}>
                    {m.missed ? "Missed call to Northfield" : `${m.direction === "out" ? "From" : "To"} ${m.author ?? "Northfield"}, ${m.outcome ?? "call"}${m.duration ? `, ${Math.max(1, Math.round(m.duration / 60))} min` : ""}`}
                    <small>{dayLabel(new Date(m.at))} {fmtTime24(new Date(m.at))}</small>
                  </div>
                ))}
                {app === "call" && <button className="btn btn-p mt-2" disabled={ringingOut} onClick={dialOffice}><Phone className="ico" aria-hidden />{ringingOut ? "Ringing Northfield" : "Call Northfield"}</button>}
                {app === "video" && <p className="soft text-sm mt-2">Video calls start from the counsellor&apos;s desk.</p>}
              </>
            )}
            {msgs && app !== "call" && app !== "video" && (
              <>
                {app === "email" && !canEmail && <p className="soft text-sm">This persona has no email address.</p>}
                {shown.length === 0 && canEmail && <p className="soft text-sm">No messages yet. Write to Northfield below.</p>}
                {shown.map((m, i) => {
                  // A day label before the first message of each day, as messaging apps do.
                  const day = dayLabel(new Date(m.at));
                  const newDay = i === 0 || dayLabel(new Date(shown[i - 1].at)) !== day;
                  return (
                    <div key={m.id}>
                      {newDay && <p className="soft text-center my-2" style={{ fontSize: 12 }} role="separator" aria-label={day}>{day}</p>}
                      <div className={"m" + (m.direction === "in" ? " u" : "")}>
                        <Text body={m.body} />
                        <small>{m.direction === "out" && m.author ? `${m.author}, ` : ""}{fmtTime24(new Date(m.at))}</small>
                      </div>
                    </div>
                  );
                })}
              </>
            )}
            <div ref={endRef} />
          </div>
          {app !== "call" && app !== "video" && (
            <form className="flex gap-2 px-3.5 py-2.5" onSubmit={send}>
              <input className="find" style={{ flex: 1, width: 0 }} placeholder="Message" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} disabled={app === "email" && !canEmail} />
              <button className="btn btn-p" disabled={!text.trim() || (app === "email" && !canEmail)}>Send</button>
            </form>
          )}
          {err && <p className="late text-sm px-3.5 pb-2" role="alert">{err}</p>}
          <div className="apps">{APPS.map((a) => <button key={a.id} aria-pressed={app === a.id} onClick={() => setApp(a.id)}>{a.label}</button>)}</div>
        </div>

        <div style={{ maxWidth: 420 }}>
          <h2 className="text-[16px]">Try this</h2>
          <ol className="mt-2 list-decimal pl-5 space-y-1">
            <li>Send a WhatsApp with a phone number in it, like &quot;call my father on 00000 12345&quot;.</li>
            <li>Open the counsellor&apos;s desk in another window. The message arrives within 3 seconds, with the number sealed.</li>
            <li>Send an SMS as the same student. It joins the same timeline.</li>
            <li>Reply from the desk. The reply shows up here.</li>
            <li>Press Call on the desk. This phone rings. Accept, talk, end, and the desk asks for the outcome.</li>
            <li>Press Who opened my details. The student sees every staff member who opened the record, and can stop all contact.</li>
          </ol>
          <p className="soft text-sm mt-4">Every message is sent to <span className="num">/api/gateway</span> as a signed provider webhook, the same way WhatsApp or an SMS provider would send it. Nothing here writes to the database directly.</p>
        </div>
      </div>
    </div>
  );
}
