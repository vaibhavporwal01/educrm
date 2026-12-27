"use client";
import "./leads.css";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { officeFetch } from "@/lib/client/device";
import { useOffice } from "./OfficeShell";
import { fmtDuration, STAGE_LABEL } from "@/lib/time";

type Data = {
  total: number | null; tooFew: boolean;
  funnel?: { stage: string; count: number | null; share: number | null }[];
  reply?: { label: string; n: number | null; share: number | null; tooFew: boolean }[]; replyOld?: number | null;
  weeks?: { week: string; n: number }[];
  heat?: number[][]; outsideBlocks?: number;
  compare?: { label: string | null; n: number | null; value: number | null; hidden: boolean; tooFew: boolean; groups?: number }[];
  lost?: { reason: string; n: number | null; share: number | null }[]; lostTotal?: number | null;
  findings?: { title: string; detail: string }[];
  filters: { teams: string[]; courses: string[]; sources: string[]; teamName: string | null };
};

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BLOCKS = ["9 AM", "11 AM", "1 PM", "3 PM", "5 PM", "7 PM", "9 PM"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MEASURE: Record<string, string> = { applied: "Share who applied", enrolled: "Share enrolled", enquiries: "Enquiries", first_reply: "Usual first reply" };
const GROUP: Record<string, string> = { source: "by source", course: "by course", language: "by language", city: "by city", intake: "by intake", counsellor: "by counsellor" };
const FEW = "Fewer than 5";

function istDay(iso: string) {
  const d = new Date(new Date(iso).getTime() + 330 * 60000);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** One bar row: label, bar, value. Readable as text: the row has an aria-label with the same words. */
function Bar({ label, width, value, sub, grey, tip }: { label: string; width: number; value: string; sub?: string; grey?: boolean; tip: string }) {
  return (
    <div role="listitem" aria-label={tip} style={{ display: "contents" }}>
      <span aria-hidden>{label}</span>
      <div className="bar0" data-tip={tip} tabIndex={0} aria-hidden><i className={grey ? "x" : undefined} style={{ width: `${Math.max(0, Math.min(100, width))}%` }} /></div>
      <span className="r" aria-hidden>{value} {sub && <span className="soft">{sub}</span>}</span>
    </div>
  );
}

function Note({ label, text }: { label: string | null; text: string }) {
  return (
    <div role="listitem" style={{ display: "contents" }}>
      <span>{label ?? ""}</span><span className="soft wide">{text}</span>
    </div>
  );
}

export function Analytics() {
  const { me } = useOffice();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const get = (k: string, d = "") => params.get(k) ?? d;
  const measure = get("measure", "applied");
  const group = get("group", "source");

  const setParam = useCallback((k: string, v: string) => {
    const p = new URLSearchParams(params.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`${pathname}${p.toString() ? "?" + p : ""}`, { scroll: false });
  }, [params, pathname, router]);

  const load = useCallback(async () => {
    setError(null);
    const r = await officeFetch<Data>(`/api/office/analytics${params.toString() ? "?" + params : ""}`);
    if (r.ok) setData(r.data);
    else if (r.data.error !== "outside_office") setError(r.data.message ?? "Analytics didn't load.");
  }, [params]);
  useEffect(() => { setData(null); load(); }, [load]);

  const d = data;
  const fmtVal = (v: number | null) => (v === null ? "" : measure === "enquiries" ? String(v) : measure === "first_reply" ? fmtDuration(v) : `${v}%`);
  const cmpMax = d?.compare ? Math.max(1, ...d.compare.map((c) => c.value ?? 0)) : 1;
  const heatMax = d?.heat ? Math.max(1, ...d.heat.flat()) : 1;
  const weekMax = d?.weeks ? Math.max(1, ...d.weeks.map((w) => w.n)) : 1;
  const lostMax = d?.lost ? Math.max(1, ...d.lost.map((l) => l.n ?? 0)) : 1;
  const firstCount = d?.funnel?.[0]?.count ?? 1;

  return (
    <div className="pane page flex-1">
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Analytics</h1>
        <span className="soft hidden md:inline">Totals only. No names or contacts on this page.</span>
      </div>
      <div className="bar">
        <select className="select" aria-label="Period" value={get("period", "90")} onChange={(e) => setParam("period", e.target.value === "90" ? "" : e.target.value)}>
          <option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="all">All time</option>
        </select>
        <select className="select" aria-label="Course" value={get("course")} onChange={(e) => setParam("course", e.target.value)}>
          <option value="">All courses</option>{d?.filters.courses.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="select" aria-label="Source" value={get("source")} onChange={(e) => setParam("source", e.target.value)}>
          <option value="">All sources</option>{d?.filters.sources.map((c) => <option key={c}>{c}</option>)}
        </select>
        {me.role === "manager" ? (
          <select className="select" aria-label="Team" value={get("team")} onChange={(e) => setParam("team", e.target.value)}>
            <option value="">Both teams</option>{d?.filters.teams.map((t) => <option key={t}>{t}</option>)}
          </select>
        ) : <span className="soft text-sm">{me.teamName ?? ""}</span>}
        <span className="soft right num text-sm">{d ? (d.total === null ? "Fewer than 5 students" : `${d.total.toLocaleString("en-IN")} students, synthetic data`) : ""}</span>
      </div>
      <div className="scroll">
        {error && <p className="msg late" role="alert">{error} <button className="btn ml-2" onClick={load}>Try again</button></p>}
        {!d && !error && <div className="find3" aria-busy="true">{[0, 1, 2].map((i) => <div key={i}><span className="ph" style={{ width: "80%", height: 14 }} /><span className="ph mt-2" style={{ width: "50%" }} /></div>)}</div>}
        {d?.tooFew && <p className="al">Fewer than 5 students match these filters, so nothing is shown. Widen the period or clear a filter.</p>}
        {d && !d.tooFew && (
          <>
            <section className="find3" aria-label="What stands out">
              {d.findings && d.findings.length > 0 ? d.findings.map((f, i) => (
                <div key={i}><h2>{f.title}</h2><p className="soft">{f.detail}</p></div>
              )) : <div><h2>Not enough data to point anything out yet.</h2><p className="soft">Sentences appear when two groups have 20 or more students and the gap is clear.</p></div>}
            </section>
            <div className="gr">
              <section aria-labelledby="a1">
                <h2 id="a1">How far students get</h2>
                <p className="soft">Reached each stage, and the share of the stage before</p>
                <div className="b" role="list">
                  {d.funnel?.map((f) => f.count === null
                    ? <Note key={f.stage} label={STAGE_LABEL[f.stage]} text={FEW} />
                    : <Bar key={f.stage} label={STAGE_LABEL[f.stage]} width={(f.count / (firstCount || 1)) * 100} value={f.count.toLocaleString("en-IN")} sub={f.share === null ? "" : `${f.share}%`}
                        tip={`${STAGE_LABEL[f.stage]}: ${f.count} students${f.share === null ? "" : `, ${f.share}% of the stage before`}`} />)}
                </div>
              </section>
              <section aria-labelledby="a2">
                <h2 id="a2">Does a fast first reply matter?</h2>
                <p className="soft">Share who applied, by time to first reply. Enquiries over 30 days old, walk-ins left out.</p>
                {d.replyOld === null ? <p className="soft">Fewer than 5 enquiries are over 30 days old. Pick a longer period.</p> : (
                  <div className="b" role="list" style={{ ["--l" as string]: "104px" }}>
                    {d.reply?.map((r, i) => r.n === null ? <Note key={r.label} label={r.label} text={FEW} />
                      : r.share === null ? <Note key={r.label} label={r.label} text={`Only ${r.n} students, too few to compare`} />
                      : <Bar key={r.label} label={r.label} width={r.share} value={`${r.share}%`} sub={`of ${r.n}`} grey={i > 0} tip={`${r.label}: ${r.share}% of ${r.n} applied`} />)}
                  </div>
                )}
                <p className="soft text-sm" style={{ marginTop: 14 }}>This shows a link, not proof. Keener students may also be easier to reach.</p>
              </section>
              <section aria-labelledby="a3">
                <h2 id="a3">Enquiries each week</h2>
                <p className="soft">Last 12 weeks</p>
                <div className="wk num" role="list" aria-label="Enquiries each week">
                  {d.weeks?.map((w, i) => (
                    <div key={w.week} role="listitem" aria-label={`Week of ${istDay(w.week)}: ${w.n} enquiries`} data-tip={`Week of ${istDay(w.week)}: ${w.n}`} tabIndex={0}>
                      <span aria-hidden>{i === d.weeks!.length - 1 || w.n === weekMax ? w.n : ""}</span>
                      <i aria-hidden style={{ height: `${(w.n / weekMax) * 150}px` }} />
                    </div>
                  ))}
                </div>
                <div className="wl" aria-hidden>{d.weeks?.map((w, i) => <span key={w.week}>{i % 2 ? istDay(w.week) : ""}</span>)}</div>
              </section>
              <section aria-labelledby="a4">
                <h2 id="a4">When enquiries arrive</h2>
                <p className="soft">Two-hour blocks, 9 AM to 11 PM, IST. Darker means more.{d.outsideBlocks ? ` ${d.outsideBlocks} came overnight.` : ""}</p>
                <table className="hm" style={{ display: "grid", width: "100%" }} aria-describedby="a4">
                  <thead style={{ display: "contents" }}><tr style={{ display: "contents" }}><td />{BLOCKS.map((b) => <th key={b} scope="col" className="h" style={{ fontWeight: 400 }}>{b}</th>)}</tr></thead>
                  <tbody style={{ display: "contents" }}>
                    {d.heat?.map((row, di) => (
                      <tr key={di} style={{ display: "contents" }}>
                        <th scope="row" className="h" style={{ fontWeight: 400, display: "grid", placeItems: "center" }}>{DAYS[di]}</th>
                        {row.map((n, bi) => {
                          const k = Math.round(10 + (n / heatMax) * 90);
                          return <td key={bi} title={`${DAYS[di]} ${BLOCKS[bi]}: ${n}`} style={{ height: 28, display: "grid", placeItems: "center", background: `color-mix(in srgb, #17594A ${k}%, #fff)`, color: k > 70 ? "#fff" : "#16201C", fontVariantNumeric: "tabular-nums" }}>{n}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section aria-labelledby="a5">
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
                  <h2 id="a5" style={{ margin: 0 }}>Compare</h2>
                  <select className="select right" aria-label="Measure" value={measure} onChange={(e) => setParam("measure", e.target.value === "applied" ? "" : e.target.value)}>
                    {Object.entries(MEASURE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                  <select className="select" aria-label="Group by" value={group} onChange={(e) => setParam("group", e.target.value === "source" ? "" : e.target.value)}>
                    {Object.entries(GROUP).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </div>
                <div className="b" role="list" style={{ ["--l" as string]: "120px" }}>
                  {d.compare?.map((c, i) => c.hidden
                    ? <Note key={"h" + i} label={null} text={`${c.groups ?? 1} more group${(c.groups ?? 1) === 1 ? "" : "s"} with fewer than 5 students each`} />
                    : c.tooFew || c.value === null ? <Note key={c.label} label={c.label} text={c.tooFew ? `Only ${c.n} students, too few to compare` : "No replies yet"} />
                    : <Bar key={c.label} label={c.label!} width={(c.value / cmpMax) * 100} value={fmtVal(c.value)} sub={measure === "enquiries" ? "" : `of ${c.n}`} tip={`${c.label}: ${fmtVal(c.value)}${measure === "enquiries" ? "" : ` of ${c.n}`}`} />)}
                </div>
                {measure === "first_reply" && <p className="soft text-sm" style={{ marginTop: 14 }}>Median time to the first reply. Walk-ins left out.</p>}
              </section>
              <section aria-labelledby="a6">
                <h2 id="a6">Why students are lost</h2>
                <p className="soft">{d.lostTotal === null ? "Fewer than 5 students marked lost" : `${d.lostTotal} students marked lost`}</p>
                {d.lostTotal !== null && (
                  <div className="b" role="list" style={{ ["--l" as string]: "160px" }}>
                    {d.lost?.map((l, i) => l.n === null ? <Note key={l.reason} label={l.reason} text={FEW} />
                      : <Bar key={l.reason} label={l.reason} width={(l.n / lostMax) * 100} value={String(l.n)} sub={`${l.share}%`} grey={i > 1} tip={`${l.reason}: ${l.n}, ${l.share}%`} />)}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
