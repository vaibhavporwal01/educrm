import "server-only";
import { z } from "zod";
import type postgres from "postgres";
import type { OfficeCtx } from "./gate";
import { UUID_RE } from "./scope";

export const REGISTER_PAGE = 25;

/** Action groups for the filter. Fixed on the server; raw input never reaches SQL as an action name. */
export const ACTION_GROUPS = {
  opened: ["open_record", "view_history"],
  lists: ["list_students", "list_pipeline", "load_queue", "load_team", "load_overview", "list_register", "load_analytics", "list_follow_ups"],
  changes: ["change_stage", "assign_student", "reassign_student", "set_availability"],
  security: ["sign_in", "register_device", "bind_device", "add_reviewer_network", "leave_office", "return_office", "approve_device", "revoke_device", "remove_network", "verify_register"],
} as const;

export const RegisterQuery = z.object({
  person: z.string().regex(UUID_RE).optional(),
  action: z.enum(["opened", "lists", "changes", "messages", "security"]).optional(),
  result: z.enum(["allowed", "denied"]).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});

/** Which register entries a user may read: counsellors their own, leads their team's, managers all. */
export function registerScope(sql: postgres.Sql, user: OfficeCtx["user"]) {
  if (user.role === "manager") return sql`true`;
  if (user.role === "lead") return sql`a.actor_id in (select id from users where team_id = ${user.teamId})`;
  return sql`a.actor_id = ${user.id}`;
}
