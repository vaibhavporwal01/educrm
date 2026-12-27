"use client";
// This browser's device key (non-extractable, in IndexedDB) and the one signed fetch helper for /api/office.
import { b64url, ECDSA, ECDSA_SIGN, signedText } from "../sig";

type Stored = { privateKey: CryptoKey; publicJwk: JsonWebKey; deviceId: string | null };

const DB = "educrm";
const STORE = "device";
const KEY = "this-browser";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

export async function loadDevice(): Promise<Stored | null> {
  try {
    return (await idb<Stored | undefined>("readonly", (s) => s.get(KEY))) ?? null;
  } catch {
    return null;
  }
}

/** Makes a new P-256 key pair. The private key can't be exported, even by this page. */
export async function createDeviceKey(): Promise<Stored> {
  const pair = await crypto.subtle.generateKey(ECDSA, false, ["sign", "verify"]);
  const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const stored: Stored = { privateKey: pair.privateKey, publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y }, deviceId: null };
  await idb("readwrite", (s) => s.put(stored, KEY));
  return stored;
}

export async function saveDeviceId(id: string) {
  const d = await loadDevice();
  if (!d) return;
  await idb("readwrite", (s) => s.put({ ...d, deviceId: id }, KEY));
}

export async function forgetDevice() {
  await idb("readwrite", (s) => s.delete(KEY));
}

// Clock correction from the server time given at login.
export function setServerTime(serverMs: number) {
  try { sessionStorage.setItem("educrm-clock", String(serverMs - Date.now())); } catch {}
}
function serverNow(): number {
  let off = 0;
  try { off = Number(sessionStorage.getItem("educrm-clock") ?? 0) || 0; } catch {}
  return Date.now() + off;
}

function nonce(): string {
  const b = new Uint8Array(18);
  crypto.getRandomValues(b);
  return b64url(b);
}

export async function signRequest(key: CryptoKey, method: string, pathWithQuery: string, body: string, deviceId: string) {
  const ts = String(serverNow());
  const n = nonce();
  const text = await signedText(method, pathWithQuery, ts, n, body);
  const sig = await crypto.subtle.sign(ECDSA_SIGN, key, new TextEncoder().encode(text));
  return { "x-device": deviceId, "x-ts": ts, "x-nonce": n, "x-sig": b64url(sig) };
}

export type OfficeResponse<T> = { ok: boolean; status: number; data: T & { error?: string; message?: string; entry?: number } };

export const LOCK_EVENT = "educrm:locked";
export type LockDetail = { code: string; entry?: number; notified?: string | null; simulated?: boolean; reviewerMode?: boolean; reason?: string };

export const UNREACHABLE_EVENT = "educrm:unreachable";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const WAITS = [2000, 4000];

/**
 * Signed call to an /api/office route. Raises the lock event when the server says the office is shut.
 * While the database wakes up (503 waking, or no answer), it retries with a fresh nonce and signature each time.
 */
export async function officeFetch<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown } = {}): Promise<OfficeResponse<T>> {
  const method = (init.method ?? "GET").toUpperCase();
  const body = init.body === undefined ? "" : JSON.stringify(init.body);
  const d = await loadDevice();
  let res: Response | null = null;
  let data = { error: "waking" } as OfficeResponse<T>["data"];
  for (let attempt = 0; attempt <= WAITS.length; attempt++) {
    const headers: Record<string, string> = body ? { "content-type": "application/json" } : {};
    if (d?.deviceId) Object.assign(headers, await signRequest(d.privateKey, method, path, body, d.deviceId));
    try {
      res = await fetch(path, { method, headers, body: body || undefined, credentials: "same-origin", cache: "no-store" });
      data = (await res.json().catch(() => ({ error: "bad_response" }))) as OfficeResponse<T>["data"];
      if (!(res.status === 503 && data?.error === "waking")) break;
    } catch {
      res = null;
      data = { error: "waking" } as OfficeResponse<T>["data"];
    }
    if (attempt < WAITS.length) await sleep(WAITS[attempt]);
  }
  if (!res || data?.error === "waking") {
    window.dispatchEvent(new CustomEvent(UNREACHABLE_EVENT));
    return { ok: false, status: res?.status ?? 503, data: { ...data, error: "waking" } };
  }
  const code = data?.error;
  if (code === "outside_office" || code === "session_locked") {
    window.dispatchEvent(new CustomEvent<LockDetail>(LOCK_EVENT, { detail: { code, ...(data as object) } as LockDetail }));
  } else if (code === "not_signed_in" || code === "no_device_proof" || code === "device_revoked" || code === "device_pending") {
    window.location.assign("/?reason=" + code);
  }
  return { ok: res.ok, status: res.status, data };
}

/** Plain fetch for public and auth routes, with the same wake-up retries. */
export async function wakeFetch(path: string, init: RequestInit = {}, makeInit?: () => Promise<RequestInit>): Promise<{ ok: boolean; status: number; data: Record<string, any>; unreachable: boolean }> {
  for (let attempt = 0; attempt <= WAITS.length; attempt++) {
    try {
      const res = await fetch(path, { credentials: "same-origin", cache: "no-store", ...(makeInit ? await makeInit() : init) });
      const data = (await res.json().catch(() => ({}))) as Record<string, any>;
      if (!(res.status === 503 && data?.error === "waking")) return { ok: res.ok, status: res.status, data, unreachable: false };
    } catch { /* network error: retry */ }
    if (attempt < WAITS.length) await sleep(WAITS[attempt]);
  }
  return { ok: false, status: 503, data: { error: "waking" }, unreachable: true };
}

/** Signed call to an /api/auth route with a given key (registration and binding). Each retry is signed again. */
export async function keyFetch(path: string, key: CryptoKey, deviceId: string, payload: unknown) {
  const body = JSON.stringify(payload);
  return wakeFetch(path, {}, async () => ({ method: "POST", headers: { "content-type": "application/json", ...(await signRequest(key, "POST", path, body, deviceId)) }, body }));
}
