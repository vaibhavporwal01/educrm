import "server-only";
import type postgres from "postgres";
import { firstName } from "./present";

// Only known, safe meta fields leave the server.
const META_KEYS = ["missed", "duration_sec", "outcome", "with", "where", "subject", "simulated", "template", "held_until", "note", "shared_number", "possible_duplicate", "to", "event", "cancelled"];

export type TimelineRow = { id: string; channel: string; direction: string; body_redacted: string; meta: Record<string, unknown>; created_at: Date; author: string | null };

export async function timelineRows(sql: postgres.Sql, studentId: string, after?: Date) {
  return after
    ? sql<TimelineRow[]>`select i.id, i.channel, i.direction, i.body_redacted, i.meta, i.created_at, u.name as author
        from interactions i left join users u on u.id = i.author_user_id where i.student_id = ${studentId} and i.created_at > ${after} order by i.created_at asc limit 100`
    : sql<TimelineRow[]>`select * from (select i.id, i.channel, i.direction, i.body_redacted, i.meta, i.created_at, u.name as author
        from interactions i left join users u on u.id = i.author_user_id where i.student_id = ${studentId} order by i.created_at desc limit 300) t order by created_at asc`;
}

export function mapTimeline(rows: TimelineRow[]) {
  return rows.map((t) => ({
    id: t.id, channel: t.channel, direction: t.direction, body: t.body_redacted, at: t.created_at,
    author: t.author ? firstName(t.author) : null,
    meta: Object.fromEntries(Object.entries(t.meta ?? {}).filter(([k]) => META_KEYS.includes(k))),
  }));
}
