import { withOffice, Refusal } from "@/lib/gate";
import { env } from "@/lib/env";
import { UUID_RE } from "@/lib/scope";
import { replyDueAt } from "@/lib/time";
import { mapTimeline, timelineRows } from "@/lib/timeline";
import { openCallFor, publicCall } from "@/lib/calls";
import { rulesFor } from "@/lib/gateway/send";

export const runtime = "nodejs";

/**
 * Polling for an open record. Needs the viewId from opening it (valid 15 minutes, same person and session),
 * so polls don't add a register entry every 2.5 seconds.
 */
export const GET = withOffice<{ id: string }>(async (ctx, { id }) => {
  const viewId = ctx.url.searchParams.get("viewId") ?? "";
  const afterRaw = ctx.url.searchParams.get("after") ?? "";
  if (!UUID_RE.test(id) || !UUID_RE.test(viewId)) throw new Refusal("bad_request", { action: "poll_record", studentId: UUID_RE.test(id) ? id : null });
  const [v] = await ctx.sql`select 1 from record_views where id = ${viewId} and student_id = ${id} and user_id = ${ctx.user.id} and session_hash = ${ctx.session.id_hash} and expires_at > now()`;
  if (!v) return { status: 410, body: { error: "view_expired", message: "Open the record again to keep it updated." }, log: null };
  const after = afterRaw && !Number.isNaN(Date.parse(afterRaw)) ? new Date(afterRaw) : new Date(Date.now() - 60000);
  const rows = await timelineRows(ctx.sql, id, after);
  const [s] = await ctx.sql<{ waiting_since: Date | null; stage: string; consent_status: string }[]>`select waiting_since, stage, consent_status from students where id = ${id}`;
  const call = await openCallFor(ctx.sql, id, ctx.user.id);
  const rules = await rulesFor(ctx.sql, id, env.reviewerMode());
  return {
    body: {
      items: mapTimeline(rows),
      replyDueAt: s?.waiting_since ? replyDueAt(s.waiting_since, env.reviewerMode()) : null,
      stage: s?.stage, call: call ? publicCall(call) : null,
      rules: { whatsappOpen: rules.whatsappOpen, quiet: rules.quiet, recentInbound: rules.recentInbound, reviewerMode: rules.reviewerMode, consent: rules.consent },
      serverTime: Date.now(),
    },
    log: null,
  };
});
