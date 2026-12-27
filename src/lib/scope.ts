import "server-only";
import type postgres from "postgres";
import type { OfficeCtx } from "./gate";

/** SQL condition on alias `s` (students) for what this user may see. */
export function studentScope(sql: postgres.Sql, user: OfficeCtx["user"], alias = "s") {
  const a = sql(alias);
  if (user.role === "manager") return sql`true`;
  if (user.role === "lead") return sql`${a}.team_id = ${user.teamId}`;
  return sql`${a}.owner_id = ${user.id}`;
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
