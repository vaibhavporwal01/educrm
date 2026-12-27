"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createDeviceKey, forgetDevice, keyFetch, loadDevice, saveDeviceId, setServerTime, wakeFetch } from "@/lib/client/device";
import { Unreachable, useRecover, useSlow, useWakeOnOpen, WakingNote } from "@/lib/client/wake";

type Step = "checking" | "password" | "register" | "pending" | "unreachable";

const REASONS: Record<string, string> = {
  not_signed_in: "Your session ended. Sign in again.",
  no_device_proof: "This browser needs to be registered before student data can open.",
  device_revoked: "A manager revoked this browser. Register it again.",
  device_pending: "This browser is waiting for a manager to approve it.",
};

const ROLES = [
  { label: "Counsellor", email: "priya@example.com" },
  { label: "Team lead", email: "arjun@example.com" },
  { label: "Manager", email: "sunil@example.com" },
];

/** A hidden text field with a Show / Hide button inside it. */
function Secret({ id, name, value, onChange, autoComplete }: { id: string; name: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} className="input" style={{ paddingRight: 60 }} type={show ? "text" : "password"} autoComplete={autoComplete} spellCheck={false}
        value={value} onChange={(e) => onChange(e.target.value)} required />
      <button type="button" className="absolute right-1 top-1/2 -translate-y-1/2 px-2 text-sm font-medium rounded"
        style={{ color: "var(--color-green)", height: 26 }} aria-pressed={show} aria-controls={id}
        onClick={() => setShow((v) => !v)}>{show ? "Hide" : "Show"}<span className="sr-only"> {name}</span></button>
    </div>
  );
}

export function LoginFlow() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("checking");
  const [who, setWho] = useState("");
  const [reviewerMode, setReviewerMode] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("Desk 1");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  // After a password check, link this browser's key to the session, or ask to register.
  async function afterSignIn(name: string) {
    setWho(name);
    const d = await loadDevice();
    if (d?.deviceId) {
      const r = await keyFetch("/api/auth/device/bind", d.privateKey, d.deviceId, { deviceId: d.deviceId });
      if (r.unreachable) { setStep("unreachable"); return; }
      if (r.ok && r.data.device?.status === "active") { router.replace("/desk"); return; }
      if (r.ok && r.data.device?.status === "pending") { setStep("pending"); return; }
      await forgetDevice();
    }
    setStep("register");
  }

  useWakeOnOpen();

  const check = useCallback(async () => {
    setStep("checking");
    const reason = new URLSearchParams(window.location.search).get("reason");
    if (reason && REASONS[reason]) setNote(REASONS[reason]);
    const r = await wakeFetch("/api/auth/me");
    const data = r.data;
    if (r.unreachable) { setStep("unreachable"); return; }
    setReviewerMode(!!data.reviewerMode);
    if (data.serverTime) setServerTime(data.serverTime);
    if (r.ok && data.user) {
      if (data.device?.status === "pending") { setWho(data.user.name); setStep("pending"); return; }
      await afterSignIn(data.user.name);
      return;
    }
    setStep("password");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { check(); }, [check]);
  useRecover(step === "unreachable", check);
  const slow = useSlow(step === "checking" || busy);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const r = await wakeFetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }) });
      const data = r.data;
      if (r.unreachable) { setStep("unreachable"); return; }
      if (!r.ok) { setError(data.message ?? "Sign-in failed. Try again."); return; }
      setServerTime(data.serverTime);
      setReviewerMode(!!data.reviewerMode);
      setPassword("");
      await afterSignIn(data.user.name);
    } finally { setBusy(false); }
  }

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      let d = await loadDevice();
      if (!d || d.deviceId) d = await createDeviceKey();
      const r = await keyFetch("/api/auth/device/register", d.privateKey, "new", { label, code, publicKeyJwk: d.publicJwk });
      if (r.unreachable) { setStep("unreachable"); return; }
      if (!r.ok) { setError(r.data.message ?? "Registration failed. Try again."); return; }
      await saveDeviceId(r.data.device.id);
      if (r.data.serverTime) setServerTime(r.data.serverTime);
      if (r.data.device.status === "pending") { setStep("pending"); return; }
      router.replace("/desk");
    } catch {
      setError("This browser can't create a secure key. Use a current version of Chrome, Edge, Firefox or Safari.");
    } finally { setBusy(false); }
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    setStep("password"); setWho("");
  }

  if (step === "unreachable") return <div className="w-full max-w-[340px]"><Unreachable onRetry={check} /></div>;
  if (step === "checking") return (
    <div className="w-full max-w-[340px]" aria-busy="true">
      <span className="ph" style={{ width: 120, height: 22 }} />
      <span className="ph mt-6" style={{ width: 80 }} /><span className="ph mt-2" style={{ width: "100%", height: 36 }} />
      <span className="ph mt-4" style={{ width: 80 }} /><span className="ph mt-2" style={{ width: "100%", height: 36 }} />
      <div className="mt-4"><WakingNote show={slow} /></div>
    </div>
  );

  return (
    <div className="w-full max-w-[340px]">
      {note && step !== "pending" && <p className="mb-4 soft" role="status">{note}</p>}
      {step === "password" && (
        <form onSubmit={signIn} noValidate>
          <h1 className="text-[22px] mb-1">Sign in</h1>
          <p className="soft mb-6">Use your work email and password.</p>
          <div className="field"><label htmlFor="email">Work email</label><input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
          <div className="field">
            <label htmlFor="pw">Password</label>
            <Secret id="pw" name="password" value={password} onChange={setPassword} autoComplete="current-password" />
          </div>
          {error && <p className="late mb-3" role="alert">{error}</p>}
          <button className="btn btn-p w-full justify-center" style={{ height: 36 }} disabled={busy || !email || !password}>{busy ? "Checking" : "Sign in"}</button>
          <div className="mt-3"><WakingNote show={slow} /></div>
          <p className="soft text-sm mt-4">{reviewerMode ? "Five wrong tries lock this account on this network for 10 minutes." : "Five wrong tries lock the account for 10 minutes."}</p>
          {reviewerMode && <p className="soft text-sm mt-2">This demo runs on free hosting, so the first load can take a few seconds.</p>}
          {reviewerMode && (
            <div className="mt-6 pt-5" style={{ borderTop: "1px solid var(--color-line)" }}>
              <p className="font-medium mb-1.5" id="try-role">Try a role</p>
              {/* Fills the email only. The password is in the submission form, never on the page. */}
              <div className="flex flex-wrap gap-x-5 gap-y-1" role="group" aria-labelledby="try-role">
                {ROLES.map((r) => (
                  <button key={r.email} type="button" className="underline underline-offset-2" style={{ color: "var(--color-green)" }}
                    onClick={() => { setEmail(r.email); setError(null); document.getElementById("pw")?.focus(); }}>{r.label}</button>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm">
                <a className="underline underline-offset-2" href="/phone">Open the student phone</a>
                <a className="underline underline-offset-2" href="/enquire">Open the enquiry page</a>
              </div>
            </div>
          )}
        </form>
      )}
      {step === "register" && (
        <form onSubmit={register} noValidate>
          <h1 className="text-[22px] mb-1">Register this browser</h1>
          <p className="soft mb-6">Signed in as {who}. This browser isn&apos;t registered yet.</p>
          {reviewerMode && (
            <div className="field">
              <label htmlFor="code">Office code</label>
              <Secret id="code" name="office code" value={code} onChange={setCode} autoComplete="off" />
              <p className="soft text-sm mt-1">Your team lead has it. Reviewers: use the code from the submission form.</p>
            </div>
          )}
          <div className="field"><label htmlFor="label">Name this device</label><input id="label" className="input" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} required /></div>
          {error && <p className="late mb-3" role="alert">{error}</p>}
          <button className="btn btn-p w-full justify-center" style={{ height: 36 }} disabled={busy || !label || (reviewerMode && !code)}>{busy ? "Registering" : reviewerMode ? "Register and open my desk" : "Ask a manager to approve"}</button>
          <p className="soft text-sm mt-4">A key is created inside this browser and can&apos;t be copied out. A stolen password won&apos;t work on another device.</p>
          {reviewerMode && <p className="soft text-sm mt-2">Registering also adds your current network as &quot;Reviewer network&quot; until 29 Dec 2026, 00:00 IST. Simulated for reviewers.</p>}
          <button type="button" className="soft text-sm mt-4 underline" onClick={signOut}>Sign out</button>
        </form>
      )}
      {step === "pending" && (
        <div>
          <h1 className="text-[22px] mb-1">Waiting for approval</h1>
          <p className="soft mb-6">Signed in as {who}. A manager needs to approve this browser and the office network before student data opens here.</p>
          <button className="btn" onClick={() => location.reload()}>Check again</button>{" "}
          <button className="btn" onClick={signOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}
