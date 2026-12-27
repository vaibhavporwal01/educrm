import "server-only";
import type postgres from "postgres";
import { db } from "./db";

export type LogEntry = {
  actorId: string | null;
  actorRole: string | null;
  deviceId: string | null;
  ip: string | null;
  action: string;
  studentId?: string | null;
  outcome: "allowed" | "denied";
  detail?: Record<string, unknown>;
};

export async function appendLog(e: LogEntry, sql: postgres.Sql = db()): Promise<number> {
  const detail = (e.detail ?? {}) as postgres.JSONValue;
  const [row] = await sql<{ id: string }[]>`
    select append_access_log(${e.actorId}, ${e.actorRole}, ${e.deviceId}, ${e.ip}, ${e.action}, ${e.studentId ?? null}, ${e.outcome}, ${sql.json(detail)}) as id`;
  return Number(row.id);
}
