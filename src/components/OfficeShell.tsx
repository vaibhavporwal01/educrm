"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Lock, Inbox, Users, Columns3, ListChecks, DoorOpen, BookCheck, ShieldAlert, UsersRound, ChartNoAxesColumn, LayoutDashboard, LogOut } from "lucide-react";
import { LOCK_EVENT, UNREACHABLE_EVENT, officeFetch, type LockDetail, keyFetch, loadDevice, wakeFetch } from "@/lib/client/device";
import { Unreachable, useRecover, useSlow, WakingNote } from "@/lib/client/wake";

type Me = { name: string; role: "counsellor" | "lead" | "manager"; teamName: string | null; availability?: string };
type Ctx = { me: Me; network: string; device: string; reviewerMode: boolean };
const OfficeContext = createContext<Ctx | null>(null);
export const useOffice = () => useContext(OfficeContext)!;

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>; roles: Me["role"][]; ready: boolean };
// Only finished screens appear. Others switch on as they are built.
const NAV: NavItem[] = [
  { href: "/desk", label: "My desk", icon: Inbox, roles: ["counsellor", "lead", "manager"], ready: true },
  { href: "/students", label: "Students", icon: Users, roles: ["counsellor", "lead", "manager"], ready: true },
  { href: "/pipeline", label: "Pipeline", icon: Columns3, roles: ["counsellor", "lead", "manager"], ready: false },
  { href: "/follow-ups", label: "Follow-ups", icon: ListChecks, roles: ["counsellor", "lead"], ready: false },
  { href: "/walk-in", label: "Walk-in", icon: DoorOpen, roles: ["counsellor", "lead", "manager"], ready: true },
  { href: "/team", label: "Team", icon: UsersRound, roles: ["lead"], ready: false },
  { href: "/overview", label: "Overview", icon: LayoutDashboard, roles: ["manager"], ready: false },
  { href: "/analytics", label: "Analytics", icon: ChartNoAxesColumn, roles: ["lead", "manager"], ready: false },
  { href: "/register", label: "Access register", icon: BookCheck, roles: ["counsellor", "lead", "manager"], ready: false },
  { href: "/break-in", label: "Break-in test", icon: ShieldAlert, roles: ["counsellor", "lead", "manager"], ready: true },
];

const ROLE: Record<Me["role"], string> = { counsellor: "Counsellor", lead: "Team lead", manager: "Manager" };
const AVAIL: Record<string, string> = { available: "Available", on_break: "On break", on_leave: "On leave" };

type State =
  | { kind: "loading" }
  | { kind: "open"; ctx: Ctx }
  | { kind: "locked"; lock: LockDetail; me?: Me; reviewerMode: boolean }
  | { kind: "error"; message: string };

export function OfficeShell({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [me, setMe] = useState<Me | null>(null);
  const [busy, setBusy] = useState(false);
  const pathname = usePathname();

  const check = useCallback(async () => {
    setState({ kind: "loading" });
    const r = await wakeFetch("/api/auth/me");
    const data = r.data;
    if (r.unreachable) { setState({ kind: "error", message: "" }); return; }
    if (!r.ok || !data.user) { window.location.assign("/?reason=not_signed_in"); return; }
    if (!data.device || data.device.status !== "active") { window.location.assign("/?reason=no_device_proof"); return; }
    setMe(data.user);
    const p = await officeFetch<{ network: string; device: string; reviewerMode: boolean }>("/api/office/presence");
    if (p.ok) setState({ kind: "open", ctx: { me: data.user, network: p.data.network, device: p.data.device, reviewerMode: p.data.reviewerMode } });
    else if (p.data.error === "outside_office" || p.data.error === "session_locked") setState({ kind: "locked", lock: { code: p.data.error, ...(p.data as object) } as LockDetail, me: data.user, reviewerMode: !!data.reviewerMode });
    else if (p.status >= 500 || p.data.error === "bad_response" || p.data.error === "waking") setState({ kind: "error", message: "" });
  }, []);

  useEffect(() => { check(); }, [check]);

  // Any outside_office answer from any screen drops the data views at once.
  useEffect(() => {
    const onLock = (e: Event) => setState((s) => ({ kind: "locked", lock: (e as CustomEvent<LockDetail>).detail, me: s.kind === "open" ? s.ctx.me : me ?? undefined, reviewerMode: s.kind === "open" ? s.ctx.reviewerMode : !!(e as CustomEvent<LockDetail>).detail.reviewerMode }));
    window.addEventListener(LOCK_EVENT, onLock);
    return () => window.removeEventListener(LOCK_EVENT, onLock);
  }, [me]);

  // After all retries fail anywhere, show "Can't reach EduCRM", then recover by itself.
  useEffect(() => {
    const onDown = () => setState({ kind: "error", message: "" });
    window.addEventListener(UNREACHABLE_EVENT, onDown);
    return () => window.removeEventListener(UNREACHABLE_EVENT, onDown);
  }, []);
  useRecover(state.kind === "error", check);
  const slow = useSlow(state.kind === "loading");

  async function setOutside(outside: boolean) {
    setBusy(true);
    try {
      const r = await officeFetch("/api/office/presence", { method: "POST", body: { outside } });
      if (r.ok && !outside) await check();
      if (r.ok && outside) await check();
    } finally { setBusy(false); }
  }

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/");
  }

  const open = state.kind === "open";
  const who = open ? state.ctx.me : me;
  const reviewer = open ? state.ctx.reviewerMode : state.kind === "locked" ? state.reviewerMode : false;
  const simulated = state.kind === "locked" && !!state.lock.simulated;

  return (
    <div className="frame">
      <div className={"office" + (state.kind === "locked" ? " shut" : "")} role="status">
        {state.kind === "locked" ? <Lock className="ico" aria-hidden /> : <Building2 className="ico" aria-hidden />}
        <span>
          {state.kind === "open" && `${state.ctx.network}, ${state.ctx.device}. Student data is open on this device.`}
          {state.kind === "locked" && (state.lock.code === "session_locked" ? "This session is locked. Student data is closed." : "Outside the office. Student data is closed.")}
          {state.kind === "loading" && "Checking this device and network."}
          {state.kind === "error" && "Can't reach the server. Student data is closed."}
        </span>
        {reviewer && open && <span className="note hidden sm:inline">Simulated for reviewers.</span>}
        {reviewer && open && <button className="act" disabled={busy} onClick={() => setOutside(true)}>Leave office</button>}
        {reviewer && simulated && <button className="act" disabled={busy} onClick={() => setOutside(false)}>Return to office</button>}
      </div>
      <main className="appgrid">
        <nav className="nav" aria-label="Main">
          <div className="brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="full" src="/logo.svg" alt="EduCRM" style={{ height: 24, width: "auto" }} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="markonly hidden" src="/mark.svg" alt="EduCRM" style={{ height: 24, width: 24 }} />
          </div>
          {who && NAV.filter((n) => n.ready && n.roles.includes(who.role)).map((n) => (
            <Link key={n.href} href={n.href} aria-current={pathname.startsWith(n.href) ? "page" : undefined} title={n.label}>
              <n.icon className="ico" aria-hidden /><span className="lbl">{n.label}</span>
            </Link>
          ))}
          {who && (
            <div className="me">
              <div className="who">{who.name}</div>
              <div className="who soft">{ROLE[who.role]}{who.teamName ? `, ${who.teamName}` : ""}{who.availability ? `. ${AVAIL[who.availability] ?? ""}` : ""}</div>
              <button className="soft mt-2 inline-flex items-center gap-1 underline" onClick={signOut} title="Sign out"><LogOut className="ico" aria-hidden /><span className="who">Sign out</span></button>
            </div>
          )}
        </nav>
        {state.kind === "open" && <OfficeContext.Provider value={state.ctx}><div className="min-h-0 flex flex-col overflow-hidden">{children}</div></OfficeContext.Provider>}
        {state.kind === "loading" && <div className="pane" aria-busy="true"><div className="head"><span className="ph" style={{ width: 160 }} /></div>{slow && <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--color-line)" }}><WakingNote show /></div>}{[0, 1, 2, 3, 4].map((i) => <div key={i} className="q"><span className="ph" style={{ width: 120 + i * 20 }} /><span className="ph mt-2" style={{ width: 220 }} /></div>)}</div>}
        {state.kind === "error" && <div className="shutpane"><Unreachable onRetry={check} /></div>}
        {state.kind === "locked" && <Locked lock={state.lock} reviewer={reviewer} onRetry={check} />}
      </main>
    </div>
  );
}

function Locked({ lock, reviewer, onRetry }: { lock: LockDetail; reviewer: boolean; onRetry: () => void }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sessionLocked = lock.code === "session_locked";

  async function addNetwork(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const d = await loadDevice();
      if (!d?.deviceId) { window.location.assign("/?reason=no_device_proof"); return; }
      const r = await keyFetch("/api/auth/reviewer-network", d.privateKey, d.deviceId, { code });
      if (r.ok) onRetry(); else setMsg(r.data.message ?? "That didn't work. Try again.");
    } finally { setBusy(false); }
  }

  return (
    <div className="shutpane">
      <div>
        <Lock className="ico" style={{ width: 28, height: 28, color: "var(--color-red)" }} aria-hidden />
        <h1>{sessionLocked ? "This session is locked" : "This desk only opens in the office"}</h1>
        <p className="soft">
          {sessionLocked ? (lock.reason ?? "Too many records were opened in a short time.") + " Sign in again or ask your team lead."
            : lock.simulated ? "You pressed Leave office, so this browser now acts as if it were outside. No student data was sent to this device. Simulated for reviewers."
            : "Your password is correct, but this network isn't registered. No student data was sent to this device."}
        </p>
        <dl>
          <dt>Recorded</dt><dd className="num">{lock.entry ? `Entry ${lock.entry.toLocaleString("en-IN")} in the access register` : "In the access register"}</dd>
          {lock.notified && <><dt>Sent to</dt><dd>{lock.notified}</dd></>}
        </dl>
        <button className="btn" onClick={onRetry}>Try again</button>
        {reviewer && !lock.simulated && !sessionLocked && (
          <form onSubmit={addNetwork} className="mt-6">
            <p className="soft text-sm mb-2">Reviewer and your network changed? Enter the reviewer code again to add this network. Simulated for reviewers.</p>
            <div className="flex gap-2">
              <input className="input" style={{ height: 32 }} aria-label="Reviewer code" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" />
              <button className="btn" disabled={busy || !code}>Add this network</button>
            </div>
            {msg && <p className="late mt-2" role="alert">{msg}</p>}
          </form>
        )}
      </div>
    </div>
  );
}
