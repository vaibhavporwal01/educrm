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
