"use client";
import { useEffect, useState } from "react";

export const WAKING_TEXT = "Waking up the demo database. This takes a few seconds after a quiet spell.";

/** True once `active` has stayed true for 1.5 seconds. */
export function useSlow(active: boolean, ms = 1500): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return slow;
}

export function WakingNote({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="soft text-sm" role="status">{WAKING_TEXT}</p>;
}

export async function healthOk(): Promise<boolean> {
  try {
    const r = await fetch("/api/health", { cache: "no-store" });
    return r.ok;
  } catch {
    return false;
  }
}

/** Pings /api/health when a page opens, so the database wakes before anyone clicks. */
export function useWakeOnOpen() {
  useEffect(() => { void healthOk(); }, []);
}

/** While `down`, checks /api/health every 3 seconds and calls `onUp` once it answers. */
export function useRecover(down: boolean, onUp: () => void) {
  useEffect(() => {
    if (!down) return;
    let live = true;
    const t = setInterval(async () => { if (live && (await healthOk())) { live = false; clearInterval(t); onUp(); } }, 3000);
    return () => { live = false; clearInterval(t); };
  }, [down, onUp]);
}

export function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div>
      <h1 className="text-[22px] mb-1">Can&apos;t reach EduCRM</h1>
      <p className="soft">The database didn&apos;t answer after several tries. This page keeps checking and opens by itself when it is back.</p>
      <button className="btn mt-4" onClick={onRetry}>Try again</button>
    </div>
  );
}
