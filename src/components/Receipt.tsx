"use client";
import { useCallback, useEffect, useState } from "react";
import { wakeFetch } from "@/lib/client/device";
import { Unreachable, useRecover, useSlow, useWakeOnOpen, WakingNote } from "@/lib/client/wake";
import { dayLabel, fmtTime24 } from "@/lib/time";

type Row = { who: string; role: string; why: string; lastAt: string; times: number };
type View = { firstName: string; consent: { status: string; at: string | null; channels: string[] }; from: string | null; to: string | null; rows: Row[] };

const CH: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "email", call: "calls" };
const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
const dayYear = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
function list(xs: string[]) {
  return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

export function Receipt({ token }: { token: string }) {
  useWakeOnOpen();
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [down, setDown] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  const slow = useSlow(!view && !err && !down);

  const load = useCallback(async () => {
    const r = await wakeFetch(`/api/receipt/${encodeURIComponent(token)}`);
    if (r.unreachable) { setDown(true); return; }
    setDown(false);
    if (r.ok) setView(r.data as View); else setErr(r.data.message ?? "This link didn't open.");
  }, [token]);
  useEffect(() => { load(); }, [load]);
  useRecover(down, load);

  async function stop() {
    setBusy(true);
    try {
      const r = await wakeFetch(`/api/receipt/${encodeURIComponent(token)}/stop`, { method: "POST" });
      if (r.ok) { setStopped(true); setConfirm(false); load(); } else setErr(r.data.message ?? "That didn't work. Try again.");
    } finally { setBusy(false); }
  }

  const withdrawn = view?.consent.status === "withdrawn";
  return (
    <div className="min-h-screen flex flex-col bg-paper">
      <main className="flex-1" style={{ background: "#fff" }}>
        <div style={{ maxWidth: 640, margin: "0 auto", padding: "48px 24px" }}>
          <p className="soft flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/northfield-mark.svg" alt="" style={{ height: 20, width: 20 }} />Northfield Business School
          </p>
          {down && <div className="mt-6"><Unreachable onRetry={load} /></div>}
          {err && !view && <><h1 className="text-[28px] mt-1 mb-2">This link didn&apos;t open</h1><p className="soft">{err}</p></>}
          {!view && !err && !down && (
            <div aria-busy="true" className="mt-2">
              <span className="ph" style={{ width: 320, height: 28 }} />
              <span className="ph mt-3" style={{ width: 260 }} />
              <div className="mt-6 space-y-3">{[0, 1, 2].map((i) => <span key={i} className="ph" style={{ width: "100%", height: 20 }} />)}</div>
              <div className="mt-4"><WakingNote show={slow} /></div>
            </div>
          )}
          {view && (
            <>
              <h1 className="text-[28px] mt-1 mb-2">
                {view.rows.length === 0 ? `${view.firstName}, nobody has opened your details yet` : `${view.firstName}, ${view.rows.length} ${view.rows.length === 1 ? "person" : "people"} opened your details`}
              </h1>
              <p className="soft">
                {view.from && view.to ? (dayYear(view.from) === dayYear(view.to) ? `On ${dayYear(view.to)}. ` : `From ${day(view.from)} to ${dayYear(view.to)}. `) : ""}None of them could see your full number or email.
              </p>
              {view.rows.length > 0 && (
                <div className="overflow-x-auto mt-6">
                  <table className="dt" style={{ minWidth: 480 }}>
                    <thead><tr><th>Who</th><th>Why</th><th>Last opened</th><th className="r">Times</th></tr></thead>
                    <tbody>
                      {view.rows.map((r, i) => (
                        <tr key={i}>
                          <td style={{ whiteSpace: "normal", overflowWrap: "anywhere", paddingTop: 8, paddingBottom: 8 }}><b className="font-semibold">{r.who}</b>, {r.role}</td>
                          <td style={{ whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 320, paddingTop: 8, paddingBottom: 8, lineHeight: 1.4 }}>{r.why}</td>
                          <td className="num">{dayLabel(new Date(r.lastAt))} {fmtTime24(new Date(r.lastAt))}</td>
                          <td className="r num">{r.times}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div style={{ marginTop: 32, borderTop: "1px solid var(--color-line)", paddingTop: 20 }}>
                <h2 className="text-[16px]">You are in control</h2>
                {withdrawn ? (
                  <p className="mt-1" role="status">{stopped ? "Done. " : ""}You stopped all contact. Northfield can&apos;t message or call you on any channel. To start again, ask at the front desk.</p>
                ) : (
                  <>
                    <p className="soft mt-1 mb-3.5">
                      {view.consent.at ? `You agreed on ${day(view.consent.at)} to be contacted about admission` : "You agreed to be contacted about admission"}
                      {view.consent.channels.length ? `, on ${list(view.consent.channels.map((c) => CH[c] ?? c))}.` : "."}
                    </p>
                    {!confirm && <button className="btn" style={{ color: "var(--color-red)" }} onClick={() => setConfirm(true)}>Stop all contact</button>}
                    {confirm && (
                      <div role="alertdialog" aria-label="Confirm stop all contact">
                        <p className="mb-2">Stop every message and call from Northfield? Your counsellor will see that you stopped contact.</p>
                        <div className="flex gap-2 flex-wrap">
                          <button className="btn" style={{ color: "var(--color-red)" }} disabled={busy} onClick={stop}>{busy ? "Stopping" : "Yes, stop all contact"}</button>
                          <button className="btn" disabled={busy} onClick={() => setConfirm(false)}>Keep contact</button>
                        </div>
                      </div>
                    )}
                  </>
                )}
                {err && view && <p className="late text-sm mt-2" role="alert">{err}</p>}
                <p className="soft text-sm mt-4">Questions about your data: write to privacy@northfield.example. This link works for 7 days.</p>
              </div>
            </>
          )}
        </div>
      </main>
      <div className="runs">Runs on EduCRM. Demo page with synthetic data.</div>
    </div>
  );
}
