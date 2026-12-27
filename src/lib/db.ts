import "server-only";
import postgres from "postgres";
import { env } from "./env";

const g = globalThis as unknown as { __sql?: postgres.Sql; __sqlUrl?: string };

export function db(): postgres.Sql {
  const url = env.databaseUrl();
  if (!g.__sql || g.__sqlUrl !== url) {
    g.__sql = postgres(url, { prepare: false, max: 5, idle_timeout: 20, connect_timeout: 3, onnotice: () => {} });
    g.__sqlUrl = url;
  }
  return g.__sql;
}

const CONNECT_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "CONNECT_TIMEOUT", "CONNECTION_CLOSED", "CONNECTION_ENDED", "CONNECTION_DESTROYED", "57P03", "53300"]);

/** True when the error means we never got a working connection, so nothing was written. */
export function isConnectError(e: unknown): boolean {
  const err = (e ?? {}) as { code?: string; errno?: string; message?: string; severity?: string };
  if (CONNECT_CODES.has(err.code ?? "") || CONNECT_CODES.has(err.errno ?? "")) return true;
  // A Postgres error from a running server (it has a severity) means we were connected.
  if (err.severity) return false;
  return /connect|terminat|starting up|timed? ?out/i.test(err.message ?? "");
}

export class DbWaking extends Error {
  constructor() { super("Database is waking up"); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Checks the database answers before any work starts. Retries only connection failures,
 * up to 3 attempts over about 10 seconds (Neon free databases sleep after 5 quiet minutes).
 * Nothing has been written when this retries.
 */
/**
 * Browser-facing routes pass 1: the browser does the retrying (3 tries, waiting 1 s then 2 s, re-signed).
 * With a 3 s connect timeout the worst case is 3 x 3 s + 3 s = 12 s. The gateway keeps 3 tries on the server.
 */
export async function ensureDb(attempts = 3): Promise<postgres.Sql> {
  const sql = db();
  const waits = [1000, 2000];
  for (let i = 0; i < attempts; i++) {
    try {
      await sql`select 1`;
      return sql;
    } catch (e) {
      if (!isConnectError(e) || i === attempts - 1) {
        if (isConnectError(e)) throw new DbWaking();
        throw e;
      }
      await sleep(waits[i] ?? 3000);
    }
  }
  throw new DbWaking();
}
