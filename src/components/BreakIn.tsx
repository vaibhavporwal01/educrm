"use client";
import { useState } from "react";
import { loadDevice, officeFetch, signRequest } from "@/lib/client/device";
import { ECDSA } from "@/lib/sig";
import { useOffice } from "./OfficeShell";

type Result = { refused: boolean; summary: string; entries: number[]; ms: number; note?: string };
type Attack = { id: number; title: string; what: string; expect: string; run: () => Promise<Omit<Result, "ms">> };

async function raw(method: string, path: string, headers: Record<string, string> = {}, body?: string) {
  const res = await fetch(path, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body, credentials: "same-origin", cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data: data as { error?: string; entry?: number; message?: string } };
}

async function signed(method: string, path: string, body = "") {
  const d = await loadDevice();
  if (!d?.deviceId) throw new Error("This browser has no device key.");
  return signRequest(d.privateKey, method, path, body, d.deviceId);
}

const ids = (...xs: (number | undefined)[]) => xs.filter((x): x is number => typeof x === "number");

export function BreakIn() {
  const { reviewerMode, me } = useOffice();
  const [results, setResults] = useState<Record<number, Result | "running">>({});

  const attacks: Attack[] = [
    { id: 1, title: "Use a stolen login", what: "Sends your session cookie to the server without this browser's key.", expect: "401 no_device_proof",
      run: async () => {
        const r = await raw("GET", "/api/office/queue");
        return { refused: r.status === 401 && r.data.error === "no_device_proof", summary: `${r.status} ${r.data.error ?? ""}`, entries: ids(r.data.entry) };
      } },
    { id: 2, title: "Send a copied request again", what: "Repeats a request that already worked once.", expect: "401 replayed",
      run: async () => {
        const h = await signed("GET", "/api/office/queue?poll=1");
        const first = await raw("GET", "/api/office/queue?poll=1", h);
        const again = await raw("GET", "/api/office/queue?poll=1", h);
        return { refused: again.status === 401 && again.data.error === "replayed", summary: `first ${first.status}, copy ${again.status} ${again.data.error ?? ""}`, entries: ids(again.data.entry) };
      } },
    { id: 3, title: "Use another device's key", what: "Signs the request with a key the office never registered.", expect: "401 bad_signature",
      run: async () => {
        const d = await loadDevice();
        const other = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
        const h = await signRequest(other.privateKey, "GET", "/api/office/queue", "", d?.deviceId ?? "none");
        const r = await raw("GET", "/api/office/queue", h);
        return { refused: r.status === 401 && r.data.error === "bad_signature", summary: `${r.status} ${r.data.error ?? ""}`, entries: ids(r.data.entry) };
      } },
    { id: 4, title: "Switch to another student", what: "Changes the student after the request was signed.", expect: "401 bad_signature",
      run: async () => {
        const t = await officeFetch<{ mine: string | null; notMine: string | null }>("/api/office/break-in/target");
        const mine = t.data.mine ?? crypto.randomUUID();
        const other = t.data.notMine ?? crypto.randomUUID();
        const h = await signed("GET", `/api/office/students/${mine}`);
        const r = await raw("GET", `/api/office/students/${other}`, h);
        return { refused: r.status === 401 && r.data.error === "bad_signature", summary: `${r.status} ${r.data.error ?? ""}`, entries: ids(r.data.entry) };
      } },
    { id: 5, title: "Download every student", what: "Asks for an export, then for 5,000 rows at once.", expect: "404 and 400",
      run: async () => {
        const a = await raw("GET", "/api/office/export?format=csv", await signed("GET", "/api/office/export?format=csv"));
        const b = await raw("GET", "/api/office/students?limit=5000", await signed("GET", "/api/office/students?limit=5000"));
        return { refused: a.status === 404 && b.status === 400, summary: `${a.status} and ${b.status}`, entries: ids(a.data.entry, b.data.entry) };
      } },
    { id: 6, title: "Open another counsellor's student", what: "Guesses the record address of a student who isn't yours.", expect: "404",
      run: async () => {
        const t = await officeFetch<{ notMine: string | null }>("/api/office/break-in/target");
        const target = t.data.notMine ?? crypto.randomUUID();
        const path = `/api/office/students/${target}`;
        const r = await raw("GET", path, await signed("GET", path));
        return { refused: r.status === 404, summary: `${r.status} ${r.data.error ?? ""}`, entries: ids(r.data.entry), note: t.data.notMine ? undefined : "Managers may see every student, so a made-up record address was used." };
      } },
    { id: 7, title: "Edit the access register", what: "The server runs an UPDATE on an old register entry.", expect: "Refused by the database",
      run: async () => {
        const r = await officeFetch<{ chainOk: boolean }>("/api/office/break-in/tamper", { method: "POST", body: {} });
        return { refused: r.status === 409, summary: `${r.status}, database said: ${r.data.message ?? r.data.error}`, entries: ids(r.data.entry), note: r.data.chainOk ? "Check the register: the hash chain is intact." : "The hash chain check failed." };
      } },
    { id: 8, title: "Leave the office", what: "Simulated here. For the real thing, open this link on mobile data.", expect: "403 outside_office",
      run: async () => {
        if (!reviewerMode) return { refused: false, summary: "Not run: reviewer mode is off", entries: [], note: "Open this link on mobile data to see the real refusal." };
        const out = JSON.stringify({ outside: true });
        await raw("POST", "/api/office/presence", await signed("POST", "/api/office/presence", out), out);
        const r = await raw("GET", "/api/office/queue?poll=1", await signed("GET", "/api/office/queue?poll=1"));
        const back = JSON.stringify({ outside: false });
        await raw("POST", "/api/office/presence", await signed("POST", "/api/office/presence", back), back);
        return { refused: r.status === 403 && r.data.error === "outside_office", summary: `${r.status} ${r.data.error ?? ""}`, entries: ids(r.data.entry), note: "You were put back in the office afterwards." };
      } },
  ];

  async function run(a: Attack) {
    setResults((x) => ({ ...x, [a.id]: "running" }));
    const t0 = performance.now();
    try {
      const r = await a.run();
      setResults((x) => ({ ...x, [a.id]: { ...r, ms: Math.round(performance.now() - t0) } }));
    } catch (e) {
      setResults((x) => ({ ...x, [a.id]: { refused: false, summary: e instanceof Error ? e.message : "Failed to run", entries: [], ms: Math.round(performance.now() - t0) } }));
    }
  }
  async function runAll() { for (const a of attacks) await run(a); }

  return (
    <div className="pane page flex-1" style={{ borderLeft: "1px solid var(--color-line)" }}>
      <div className="head" style={{ padding: "0 24px" }}>
        <h1>Break-in test</h1><span className="soft hidden md:inline">Real attacks on this live app, using your own login.</span>
        <button className="btn btn-p" style={{ marginLeft: "auto" }} onClick={runAll} disabled={Object.values(results).includes("running")}>Run all 8</button>
      </div>
      <p className="soft text-sm px-6 py-3" style={{ borderBottom: "1px solid var(--color-line)" }}>
        Each attack sends real requests from this browser as {me.name}. The server answers, and every refusal is written to the access register. None of them opens more than one student, so they never trip the 30-student lock.
      </p>
      {attacks.map((a) => {
        const r = results[a.id];
        return (
          <div key={a.id} className="atk">
            <div><h2 className="text-[14px]">{a.id}. {a.title}</h2><p className="soft">{a.what}</p><p className="soft text-sm">Expect: {a.expect}</p></div>
            <div className="num" aria-live="polite">
              {!r && <span className="soft text-sm">Not run yet</span>}
              {r === "running" && <span className="soft text-sm">Running</span>}
              {r && r !== "running" && (
                <>
                  <span className={r.refused ? "refused" : "late"}>{r.refused ? "Refused" : "Not refused"}</span>, {r.summary}
                  <p className="soft text-sm">{r.entries.length ? `Entry ${r.entries.map((e) => e.toLocaleString("en-IN")).join(" and ")}, ` : ""}{r.ms} ms</p>
                  {r.note && <p className="soft text-sm">{r.note}</p>}
                </>
              )}
            </div>
            <button className="btn" onClick={() => run(a)} disabled={r === "running"}>{r && r !== "running" ? "Run again" : "Run"}</button>
          </div>
        );
      })}
    </div>
  );
}
