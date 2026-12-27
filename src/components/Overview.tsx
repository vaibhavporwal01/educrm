"use client";
import "./leads.css";
import { useCallback, useEffect, useState } from "react";
import { officeFetch } from "@/lib/client/device";
import { DataTable, type Column } from "./DataTable";
import { fmtDate, fmtDuration, fmtWhen, STAGE_LABEL } from "@/lib/time";

type Source = { source: string; enquiries: number; applied: number; enrolled: number };
type Counsellor = { id: string; name: string; team: string | null; open: number; late: number; enrolled: number; usualFirstReply: number | null; availability: string };
type Alert = { id: string; kind: string; severity: string; detail: string; at: string };
type Device = { id: string; label: string; status: string; registeredBy: string; lastUsed: string | null; createdAt: string; network: string | null; current: boolean };
type Network = { id: string; label: string; cidr: string; expiresAt: string | null; current: boolean };
type Data = { period: number; funnel: { stage: string; count: number }[]; sources: Source[]; counsellors: Counsellor[]; alerts: Alert[]; devices: Device[]; deviceTotal: number; networks: Network[] };

const ALERT_TITLE: Record<string, string> = {
  outside_office: "Opened outside the office", bulk_open: "Too many records opened", possible_duplicate: "Possible duplicate", shared_number: "Shared number",
};
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "0%");

export function Overview() {
  const [period, setPeriod] = useState("14");
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const r = await officeFetch<Data>(`/api/office/overview?period=${period}`);
    if (r.ok) setData(r.data);
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "The overview didn't load.");
  }, [period]);
  useEffect(() => { setData(null); load(); }, [load]);

  async function device(d: Device, action: "approve" | "revoke") {
    if (action === "revoke" && !window.confirm(`Revoke ${d.label}? Anyone using it is shut out on their next click.`)) return;
    setBusy(d.id); setMsg(null);
    const r = await officeFetch("/api/office/devices", { method: "POST", body: { deviceId: d.id, action } });
    setBusy(null);
    if (r.ok) { setMsg({ text: action === "approve" ? `${d.label} can now open student data.` : `${d.label} is revoked. Recorded in the access register.` }); load(); }
    else if (r.data.error !== "outside_office") setMsg({ text: r.data.message ?? "That didn't save.", bad: true });
  }

  async function network(n: Network) {
    if (!window.confirm(`Switch off ${n.label}? Desks on it will be shut out.`)) return;
    setBusy(n.id); setMsg(null);
    const r = await officeFetch("/api/office/networks", { method: "POST", body: { networkId: n.id, active: false } });
    setBusy(null);
    if (r.ok) { setMsg({ text: `${n.label} is switched off.` }); load(); }
    else if (r.data.error !== "outside_office") setMsg({ text: r.data.message ?? "That didn't save.", bad: true });
  }

  const total = data ? data.funnel.reduce((a, f) => a + f.count, 0) : 0;
  const max = data ? Math.max(1, ...data.funnel.map((f) => f.count)) : 1;
  const sum = data ? data.sources.reduce((a, s) => ({ enquiries: a.enquiries + s.enquiries, applied: a.applied + s.applied, enrolled: a.enrolled + s.enrolled }), { enquiries: 0, applied: 0, enrolled: 0 }) : null;
  const sourceRows: (Source & { total?: boolean })[] | null = data && sum ? [...data.sources, { source: "Total", ...sum, total: true }] : error ? [] : null;

  const B = ({ t, on }: { t: React.ReactNode; on?: boolean }) => (on ? <b className="font-medium">{t}</b> : <>{t}</>);
  const srcCols: Column<Source & { total?: boolean }>[] = [
    { key: "source", label: "Source", render: (s) => <B t={s.source} on={s.total} /> },
    { key: "enq", label: "Enquiries", align: "right", render: (s) => <B t={s.enquiries} on={s.total} /> },
    { key: "app", label: "Applied or enrolled", align: "right", render: (s) => <B t={s.applied} on={s.total} /> },
    { key: "enr", label: "Enrolled", align: "right", render: (s) => <B t={s.enrolled} on={s.total} /> },
    { key: "rate", label: "Enrolment rate", align: "right", render: (s) => <B t={pct(s.enrolled, s.enquiries)} on={s.total} /> },
  ];
  const cCols: Column<Counsellor>[] = [
    { key: "name", label: "Counsellor", name: true, render: (c) => <span className="font-medium">{c.name}</span> },
    { key: "team", label: "Team", render: (c) => c.team ?? "" },
    { key: "open", label: "Open students", align: "right", render: (c) => <span className={c.open >= 25 ? "due" : undefined}>{c.open}</span> },
    { key: "late", label: "Late replies", align: "right", render: (c) => (c.late ? <span className="late num">{c.late}</span> : 0) },
    { key: "usual", label: "Usual first reply", align: "right", render: (c) => (c.usualFirstReply === null ? <span className="soft">None yet</span> : fmtDuration(c.usualFirstReply)) },
    { key: "enr", label: "Enrolled", align: "right", render: (c) => c.enrolled },
  ];
  const STATUS: Record<string, React.ReactNode> = { active: "Active", pending: <span className="due">Waiting for approval</span>, revoked: <span className="soft">Revoked</span> };
  const dCols: Column<Device>[] = [
    { key: "label", label: "Device", name: true, render: (d) => <span className="font-medium">{d.label}{d.current ? <span className="soft" style={{ fontWeight: 400 }}>, this browser</span> : null}</span>, title: (d) => d.label },
    { key: "by", label: "Registered by", render: (d) => d.registeredBy },
    { key: "last", label: "Last used", render: (d) => (d.lastUsed ? <span className="num">{fmtWhen(new Date(d.lastUsed))}</span> : <span className="soft">Never</span>) },
    { key: "net", label: "Network", render: (d) => d.network ?? <span className="soft">None yet</span>, title: (d) => d.network ?? undefined },
    { key: "status", label: "Status", render: (d) => STATUS[d.status] ?? d.status },
    { key: "act", label: "Revoke", render: (d) => d.status === "pending"
        ? <button className="btn" disabled={busy === d.id} onClick={() => device(d, "approve")}>Approve</button>
        : d.status === "active" && !d.current ? <button className="btn" disabled={busy === d.id} onClick={() => device(d, "revoke")} aria-label={`Revoke ${d.label}`}>Revoke</button> : null },
  ];

  return (
    <div className="pane page flex-1">
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Overview</h1>
        <select className="select right" aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="14">Last 14 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>
      </div>
      {msg && <p className={"msg " + (msg.bad ? "late" : "soft")} role="status">{msg.text}</p>}
      {error && <p className="msg late" role="alert">{error} <button className="btn ml-2" onClick={load}>Try again</button></p>}
      <div className="scroll">
        <div className="two">
          <div>
            <div className="sub"><h2>Students in each stage</h2><span className="soft num">{data ? total.toLocaleString("en-IN") : ""}</span></div>
            <div className="fun" role="list" aria-label="Students in each stage, enquiries in this period">
              {!data && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} style={{ display: "contents" }}><span className="ph" style={{ width: 70 }} /><span className="ph" /><span /></div>)}
              {data?.funnel.map((f) => (
                <div key={f.stage} role="listitem" style={{ display: "contents" }} aria-label={`${STAGE_LABEL[f.stage]}: ${f.count}`}>
                  <span>{STAGE_LABEL[f.stage]}</span>
                  <i className={f.stage === "lost" ? "x" : undefined} style={{ width: `${(f.count / max) * 100}%` }} title={`${STAGE_LABEL[f.stage]}: ${f.count}`} />
                  <span className="r num">{f.count}</span>
                </div>
              ))}
            </div>
            <p className="soft text-sm" style={{ padding: "0 24px 16px" }}>Enquiries that arrived in this period, by the stage they are in now.</p>
          </div>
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
        </div>
        <div className="sub"><h2>Where students come from</h2></div>
        <DataTable caption="Where students come from" columns={srcCols} rows={sourceRows} rowKey={(s) => s.source} placeholderRows={6} empty={<span className="soft">No enquiries in this period.</span>} />
        <div className="sub"><h2>Counsellors</h2></div>
        <DataTable caption="Counsellors" columns={cCols} rows={data ? data.counsellors : error ? [] : null} rowKey={(c) => c.id} placeholderRows={6} empty={<span className="soft">No counsellors yet.</span>} />
        <div className="sub"><h2>Devices</h2><span className="soft num">{data ? `${data.deviceTotal} registered${data.deviceTotal > 25 ? ", showing the 25 most recent" : ""}` : ""}</span></div>
        <DataTable caption="Registered devices" columns={dCols} rows={data ? data.devices : error ? [] : null} rowKey={(d) => d.id} placeholderRows={3} empty={<span className="soft">No devices registered yet.</span>} />
        <div className="sub"><h2>Office networks</h2></div>
        {data?.networks.map((n) => (
          <div key={n.id} className="al flex items-center gap-2 flex-wrap">
            <span className="font-medium">{n.label}</span>
            <span className="soft num text-sm">{n.cidr}{n.expiresAt ? `, until ${fmtDate(new Date(n.expiresAt))}` : ""}{n.current ? ", you are on this one" : ""}</span>
            {!n.current && <button className="btn right" disabled={busy === n.id} onClick={() => network(n)}>Switch off</button>}
          </div>
        ))}
        {data && data.networks.length === 0 && <p className="al soft">No office networks. Desks can't open student data until one is added.</p>}
      </div>
    </div>
  );
}
