import "server-only";
import type postgres from "postgres";
import { lookupHash } from "./contacts";
import { PERSONAS } from "./personas";

// Reviewer mode: put a demo persona back the way the seed left it, so one judge can't spoil the demo for the next.
// The register is never touched: its entries keep pointing at the same student id.

/** Rows restored from the snapshot. */
const RESTORE = ["contact_points", "interactions", "stage_history", "follow_ups", "documents", "assignment_history"] as const;
/** Rows made during the demo that are simply cleared. Receipt links are kept; the register is never touched. */
const CLEAR = ["calls", "ai_cache", "record_views"] as const;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

type Snapshot = { student: Record<string, unknown>; tables: Record<string, Record<string, unknown>[]> };

export async function personaStudentId(sql: postgres.Sql | postgres.TransactionSql, key: string): Promise<string | null> {
  const p = PERSONAS.find((x) => x.key === key);
  if (!p) return null;
  const [s] = await sql<{ id: string }[]>`select s.id from students s join contact_points c on c.student_id = s.id
    where c.value_hash = ${lookupHash("phone", p.phone)} and s.is_demo_persona order by s.created_at limit 1`;
  return s?.id ?? null;
}

/** Called by the seed after it writes everything. */
export async function snapshotPersonas(sql: postgres.Sql): Promise<number> {
  let n = 0;
  for (const p of PERSONAS) {
    const id = await personaStudentId(sql, p.key);
    if (!id) continue;
    const [student] = await sql<{ j: Record<string, unknown> }[]>`select to_jsonb(s) as j from students s where s.id = ${id}`;
    const tables: Snapshot["tables"] = {};
    for (const t of RESTORE) tables[t] = (await sql<{ j: Record<string, unknown> }[]>`select to_jsonb(x) as j from ${sql(t)} x where x.student_id = ${id}`).map((r) => r.j);
    const data: Snapshot = { student: student.j, tables };
    await sql`insert into demo_snapshots (persona, student_id, seeded_at, data) values (${p.key}, ${id}, now(), ${sql.json(data as never)})
      on conflict (persona) do update set student_id = excluded.student_id, seeded_at = excluded.seeded_at, data = excluded.data`;
    n++;
  }
  return n;
}

/** Moves every timestamp forward by the time since the seed, so "27 min late" is still 27 minutes late. */
function shift<T>(v: T, ms: number): T {
  if (typeof v === "string" && ISO.test(v)) return new Date(new Date(v).getTime() + ms).toISOString() as T;
  if (Array.isArray(v)) return v as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x, ms)])) as T;
  return v;
}

export async function resetPersona(sql: postgres.Sql, key: string): Promise<{ ok: true; studentId: string } | { ok: false; reason: "unknown_persona" | "no_snapshot" }> {
  if (!PERSONAS.some((p) => p.key === key)) return { ok: false, reason: "unknown_persona" };
  const [snap] = await sql<{ student_id: string; seeded_at: Date; data: Snapshot }[]>`select student_id, seeded_at, data from demo_snapshots where persona = ${key}`;
  if (!snap) return { ok: false, reason: "no_snapshot" };
  const ms = Date.now() - snap.seeded_at.getTime();
  const id = snap.student_id;
  await sql.begin(async (tx) => {
    await tx`select id from students where id = ${id} for update`;
    for (const t of [...CLEAR, ...RESTORE]) await tx`delete from ${tx(t)} where student_id = ${id}`;
    // Messages moved to another student, or a provider id reused, are left where they are.
    const student = shift(snap.data.student, ms);
    await tx`update students s set (${tx(Object.keys(student))}) = (select ${tx(Object.keys(student))} from jsonb_populate_record(null::students, ${tx.json(student as never)})) where s.id = ${id}`;
    for (const t of RESTORE) {
      const rows = shift(snap.data.tables[t] ?? [], ms);
      if (!rows.length) continue;
      await tx`insert into ${tx(t)} select * from jsonb_populate_recordset(null::${tx(t)}, ${tx.json(rows as never)}) on conflict do nothing`;
    }
  });
  return { ok: true, studentId: id };
}

/** How old the seeded desk may get before a reviewer sign-in moves it forward. */
export const STALE_AFTER_MS = 2 * 3600000;

/**
 * Reviewer mode: move seeded waiting times, messages, follow-ups and history forward so the desk looks as it did
 * right after seeding. Only rows the seed wrote (seeded = true) move. The access register is never touched, and a
 * student's waiting time or last contact stays put once a reviewer has written to that student.
 */
export async function refreshSeededData(sql: postgres.Sql): Promise<{ shiftedMs: number }> {
  return sql.begin(async (tx) => {
    const [clock] = await tx<{ anchor: Date }[]>`select anchor from demo_clock where id = 1 for update`;
    if (!clock) return { shiftedMs: 0 };
    const ms = Date.now() - clock.anchor.getTime();
    if (ms < STALE_AFTER_MS) return { shiftedMs: 0 };
    const d = `${Math.floor(ms / 1000)} seconds`;
    const touched = tx`exists (select 1 from interactions i where i.student_id = s.id and not i.seeded)`;
    await tx`update students s set
        waiting_since = case when ${touched} then waiting_since else waiting_since + ${d}::interval end,
        last_contact_at = case when ${touched} then last_contact_at else last_contact_at + ${d}::interval end,
        next_step_at = case when exists (select 1 from follow_ups f where f.student_id = s.id and not f.seeded) then next_step_at else next_step_at + ${d}::interval end,
        created_at = created_at + ${d}::interval,
        consent_at = consent_at + ${d}::interval
      where s.seeded`;
    await tx`update interactions set created_at = created_at + ${d}::interval where seeded`;
    await tx`update follow_ups set due_at = due_at + ${d}::interval, done_at = done_at + ${d}::interval where seeded`;
    await tx`update stage_history set at = at + ${d}::interval where seeded`;
    await tx`update documents set at = at + ${d}::interval where seeded`;
    // Persona snapshots move too, so "Reset this student" matches the refreshed desk.
    await tx`update demo_snapshots set seeded_at = seeded_at + ${d}::interval`;
    await tx`update demo_clock set anchor = now() where id = 1`;
    return { shiftedMs: ms };
  });
}
