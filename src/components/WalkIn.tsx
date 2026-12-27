"use client";
import { useState } from "react";
import { officeFetch } from "@/lib/client/device";

const COURSES = ["MBA Finance", "MBA Marketing", "MBA HR", "BBA", "B.Tech CSE", "B.Tech ECE", "BCA", "MCA"];
const LANGS = ["Hindi", "English", "Marathi", "Bengali", "Malayalam"];
const EMPTY = { name: "", mobile: "", language: "Hindi", course: "BCA", cameWith: "Alone", asked: "", consent: false, under18: false, parentAgreed: false, guardianName: "" };

export function WalkIn() {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [exists, setExists] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY, v: string | boolean) => { setF((x) => ({ ...x, [k]: v })); setExists(false); };

  async function save(decision?: "new" | "existing") {
    setBusy(true); setErr(null); setDone(null);
    try {
      const r = await officeFetch<{ created: boolean; assignedTo: string | null; reason: string | null }>("/api/office/walk-in", {
        method: "POST", body: { ...f, cameWith: f.cameWith === "Alone" ? undefined : f.cameWith, decision },
      });
      if (r.status === 409 && r.data.error === "number_exists") { setExists(true); return; }
      if (!r.ok) { setErr(r.data.message ?? (r.data.error === "bad_request" ? "Fill name, mobile, language and course." : "Couldn't save. Try again.")); return; }
      setDone(r.data.created ? (r.data.assignedTo ? `Saved ${f.name}. Assigned to ${r.data.assignedTo}: ${r.data.reason}.` : `Saved ${f.name}. Waiting for the team lead to assign, no counsellor is free who speaks ${f.language}.`) : `Saved the visit to the existing record.`);
      setF(EMPTY); setExists(false);
    } finally { setBusy(false); }
  }

  const ready = f.name.trim().length > 1 && f.mobile.replace(/\D/g, "").length >= 10 && f.consent && (!f.under18 || f.parentAgreed);

  return (
    <div className="pane page flex-1" style={{ borderLeft: "1px solid var(--color-line)" }}>
      <div className="head" style={{ padding: "0 24px" }}><h1>Walk-in</h1><span className="soft">Front desk. Four fields, then save.</span></div>
      <form style={{ maxWidth: 720, padding: 24 }} onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        <div className="g2">
          <div className="field"><label htmlFor="wn">Student name</label><input id="wn" className="input" value={f.name} onChange={(e) => set("name", e.target.value)} maxLength={80} /></div>
          <div className="field"><label htmlFor="wm">Mobile</label><input id="wm" className="input" inputMode="tel" value={f.mobile} onChange={(e) => set("mobile", e.target.value)} maxLength={20} autoComplete="off" /><p className="soft text-sm mt-1">Sealed as soon as you save.</p></div>
          <div className="field"><label htmlFor="wl">Speaks</label><select id="wl" className="input" value={f.language} onChange={(e) => set("language", e.target.value)}>{LANGS.map((l) => <option key={l}>{l}</option>)}</select></div>
          <div className="field"><label htmlFor="wc">Interested in</label><select id="wc" className="input" value={f.course} onChange={(e) => set("course", e.target.value)}>{COURSES.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="field"><label htmlFor="ww">Came with</label><select id="ww" className="input" value={f.cameWith} onChange={(e) => set("cameWith", e.target.value)}>{["Alone", "Father", "Mother", "Guardian", "Friend"].map((c) => <option key={c}>{c}</option>)}</select></div>
        </div>
        <div className="field"><label htmlFor="wa">What they asked, optional</label><textarea id="wa" className="input" value={f.asked} onChange={(e) => set("asked", e.target.value)} maxLength={500} /></div>
        <div className="field">
          <label className="ck"><input type="checkbox" checked={f.consent} onChange={(e) => set("consent", e.target.checked)} /><span>I read out the privacy notice and the student agreed to be contacted about admission.</span></label>
          <label className="ck"><input type="checkbox" checked={f.under18} onChange={(e) => set("under18", e.target.checked)} /><span>Student is under 18. A parent is present and agreed.</span></label>
          {f.under18 && (
            <div className="g2 mt-2">
              <div className="field"><label htmlFor="wg">Parent&apos;s name</label><input id="wg" className="input" value={f.guardianName} onChange={(e) => set("guardianName", e.target.value)} maxLength={80} /></div>
              <label className="ck self-center"><input type="checkbox" checked={f.parentAgreed} onChange={(e) => set("parentAgreed", e.target.checked)} /><span>The parent agreed.</span></label>
            </div>
          )}
        </div>
        {exists && (
          <div className="mb-3">
            <p className="due mb-2">This mobile is already with us. If it is a shared family phone, save as a new student.</p>
            <div className="flex gap-2 flex-wrap">
              <button type="button" className="btn" disabled={busy} onClick={() => save("new")}>Save as a new student</button>
              <button type="button" className="btn" disabled={busy} onClick={() => save("existing")}>Add the visit to the existing record</button>
            </div>
          </div>
        )}
        {err && <p className="late mb-3" role="alert">{err}</p>}
        {done && <p className="mb-3" role="status">{done}</p>}
        {!exists && <button className="btn btn-p" disabled={busy || !ready}>{busy ? "Saving" : "Save and assign"}</button>}
      </form>
    </div>
  );
}
