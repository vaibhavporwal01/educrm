"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { MessagesSquare } from "lucide-react";
import { wakeFetch } from "@/lib/client/device";
import { useSlow, useWakeOnOpen, WakingNote } from "@/lib/client/wake";
import { splitSealed } from "@/lib/seal";
import { fmtTime24 } from "@/lib/time";

const COURSES = ["MBA Finance", "MBA Marketing", "MBA HR", "BBA", "B.Tech CSE", "B.Tech ECE", "BCA", "MCA"];
const CHAT_KEY = "educrm-demo-chat";

export function Enquire() {
  useWakeOnOpen();
  const [f, setF] = useState({ name: "", mobile: "", email: "", course: "MBA Finance", language: "English", preferredChannel: "whatsapp", bestTime: "After 5 PM", question: "", consent: false, under18: false, parentName: "", parentMobile: "", parentAgrees: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const slow = useSlow(busy);
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null); setBusy(true);
    try {
      const r = await wakeFetch("/api/public/enquire", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(f) });
      if (r.unreachable) { setErr("We couldn't reach the server. Try again in a moment."); return; }
      if (!r.ok) { setErr(r.data.message ?? "Check the form and try again."); return; }
      setDone(true);
    } finally { setBusy(false); }
  }

  return (
    <div className="min-h-screen flex flex-col bg-paper">
      <div className="pubtop">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/northfield-mark.svg" alt="" style={{ height: 28, width: 28 }} />
        Northfield Business School <span className="soft font-normal ml-2">Fictional college for this demo</span>
      </div>
      <main className="pub flex-1">
        <div>
          <h1>Talk to a counsellor before you apply</h1>
          <p className="soft text-[16px]" style={{ maxWidth: "46ch" }}>Fees, scholarships, hostel, placements. Ask in English or Hindi. Office hours are 9:30 AM to 6:30 PM, Monday to Saturday.</p>
          <div className="mt-8 pt-5" style={{ borderTop: "1px solid var(--color-line)", maxWidth: "46ch" }}>
            <h2 className="text-[16px]">Who sees your number</h2>
            <p className="soft mt-1">Not even your counsellor. They reach you through our system, and you can check who opened your details at any time.</p>
          </div>
          {!chatOpen && <button className="btn mt-6" onClick={() => setChatOpen(true)}><MessagesSquare className="ico" aria-hidden />Chat with us</button>}
          {chatOpen && <Chat />}
        </div>
        <div>
          {done ? (
            <div role="status">
              <h2 className="text-[22px] mb-2">Thanks, {f.name.split(" ")[0]}.</h2>
              <p>A counsellor will contact you on {f.preferredChannel === "whatsapp" ? "WhatsApp" : f.preferredChannel === "sms" ? "SMS" : f.preferredChannel === "email" ? "email" : "a call"}{f.bestTime !== "Any time" ? `, ${f.bestTime.toLowerCase()}` : ""}, during office hours.</p>
              <p className="soft mt-2">You agreed on {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} to be contacted about admission. You can stop this at any time.</p>
              <button className="btn mt-4" onClick={() => { setDone(false); setF((x) => ({ ...x, name: "", mobile: "", email: "", question: "", consent: false, under18: false, parentName: "", parentMobile: "", parentAgrees: false })); }}>Send another enquiry</button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <div className="field"><label htmlFor="n">Your name</label><input id="n" className="input" value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} autoComplete="name" /></div>
              <div className="g2">
                <div className="field"><label htmlFor="m">Mobile</label><input id="m" className="input" inputMode="tel" value={f.mobile} onChange={(e) => set("mobile", e.target.value)} maxLength={20} autoComplete="tel" /></div>
                <div className="field"><label htmlFor="e">Email, optional</label><input id="e" className="input" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} maxLength={200} autoComplete="email" /></div>
                <div className="field"><label htmlFor="c">Course</label><select id="c" className="input" value={f.course} onChange={(e) => set("course", e.target.value)}>{COURSES.map((c) => <option key={c}>{c}</option>)}</select></div>
                <div className="field"><label htmlFor="l">I prefer</label><select id="l" className="input" value={f.language} onChange={(e) => set("language", e.target.value)}><option>English</option><option>Hindi</option></select></div>
                <div className="field"><label htmlFor="ch">Contact me on</label><select id="ch" className="input" value={f.preferredChannel} onChange={(e) => set("preferredChannel", e.target.value)}><option value="whatsapp">WhatsApp</option><option value="call">Phone call</option><option value="sms">SMS</option><option value="email">Email</option></select></div>
                <div className="field"><label htmlFor="b">Best time</label><select id="b" className="input" value={f.bestTime} onChange={(e) => set("bestTime", e.target.value)}><option>Morning</option><option>Afternoon</option><option>After 5 PM</option><option>Any time</option></select></div>
              </div>
              <div className="field"><label htmlFor="q">Your question, optional</label><textarea id="q" className="input" value={f.question} onChange={(e) => set("question", e.target.value)} maxLength={500} /></div>
              <div className="field">
                <label className="ck"><input type="checkbox" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} /><span>Contact me about admission. I can stop this at any time. Privacy notice version 2026-12: we use your details only to answer your enquiry, and nobody at Northfield can see your full number.</span></label>
                <label className="ck"><input type="checkbox" checked={f.under18} onChange={(e) => set("under18", e.target.checked)} /><span>I am under 18. We will ask for a parent&apos;s number.</span></label>
              </div>
              {f.under18 && (
                <div className="g2">
                  <div className="field"><label htmlFor="pn">Parent&apos;s name</label><input id="pn" className="input" value={f.parentName} onChange={(e) => set("parentName", e.target.value)} maxLength={80} /></div>
                  <div className="field"><label htmlFor="pm">Parent&apos;s mobile</label><input id="pm" className="input" inputMode="tel" value={f.parentMobile} onChange={(e) => set("parentMobile", e.target.value)} maxLength={20} /></div>
                  <label className="ck" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={f.parentAgrees} onChange={(e) => set("parentAgrees", e.target.checked)} /><span>My parent knows and agrees to Northfield contacting us.</span></label>
                </div>
              )}
              {err && <p className="late mb-3" role="alert">{err}</p>}
              <div className="mb-2"><WakingNote show={slow} /></div>
              <button className="btn btn-p w-full justify-center" style={{ height: 40 }} disabled={busy || !f.consent}>{busy ? "Sending" : "Request a call back"}</button>
            </form>
          )}
        </div>
      </main>
      <div className="runs">Runs on EduCRM. Demo page: messages from this form go to the counsellors&apos; desk.</div>
    </div>
  );
}

type ChatMsg = { id: string; direction: string; body: string; at: string; author: string | null };

function Chat() {
  const [token, setToken] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [consent, setConsent] = useState(false);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { try { setToken(sessionStorage.getItem(CHAT_KEY)); } catch {} }, []);
  const load = useCallback(async () => {
    if (!token) return;
    const r = await wakeFetch(`/api/public/chat?token=${encodeURIComponent(token)}`);
    if (r.ok) setMsgs(r.data.messages);
  }, [token]);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 2500); return () => clearInterval(t); }, [load]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const r = await wakeFetch("/api/public/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(token ? { token, text } : { name, mobile, consent, text }) });
    if (!r.ok) { setErr(r.data.message ?? "That didn't send. Try again."); return; }
    setText("");
    if (r.data.token && r.data.token !== token) { setToken(r.data.token); try { sessionStorage.setItem(CHAT_KEY, r.data.token); } catch {} }
    else load();
  }

  return (
    <div className="chat" aria-label="Web chat">
      <div className="px-3 py-2 font-medium" style={{ borderBottom: "1px solid var(--color-line)" }}>Chat with admissions</div>
      <div className="msgs">
        {msgs.length === 0 && <p className="soft text-sm">Ask anything. A counsellor replies here during office hours.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={"m" + (m.direction === "in" ? " u" : "")}>
            {splitSealed(m.body).map((p, i) => "sealed" in p ? <span key={i} className="seal">{p.sealed === "phone" ? "number sealed" : "email sealed"}</span> : <span key={i}>{p.text}</span>)}
            <small>{m.direction === "out" ? `${m.author ?? "Counsellor"}, ` : ""}{fmtTime24(new Date(m.at))}</small>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="p-2" style={{ borderTop: "1px solid var(--color-line)" }}>
        {!token && (
          <div className="mb-2 space-y-2">
            <input className="find" style={{ width: "100%" }} placeholder="Your name" aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
            <input className="find" style={{ width: "100%" }} placeholder="Mobile" aria-label="Mobile" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} maxLength={20} />
            <label className="ck text-sm"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>A counsellor may reply and contact me about admission.</span></label>
          </div>
        )}
        <div className="flex gap-2">
          <input className="find" style={{ flex: 1, width: 0 }} placeholder="Message" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} />
          <button className="btn btn-p" disabled={!text.trim() || (!token && (!consent || !name || !mobile))}>Send</button>
        </div>
        {err && <p className="late text-sm mt-1" role="alert">{err}</p>}
      </form>
    </div>
  );
}
