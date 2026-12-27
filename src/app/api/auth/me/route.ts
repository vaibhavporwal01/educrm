import type { NextRequest } from "next/server";
import { withDb } from "@/lib/gate";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { loadSession } from "@/lib/session";
import { reply } from "@/lib/proof";

export const runtime = "nodejs";

/** Who is signed in and whether this session has a device. No student data. */
export const GET = withDb(async (req: NextRequest) => {
  const s = await loadSession(req);
  if (!s) return reply(401, { error: "not_signed_in", serverTime: Date.now(), reviewerMode: env.reviewerMode() });
  const [device] = s.device_id ? await db()<{ id: string; label: string; status: string }[]>`select id, label, status from devices where id = ${s.device_id}` : [];
  return reply(200, {
    user: { name: s.name, role: s.role, teamName: s.team_name, availability: s.availability },
    device: device ?? null,
    simulatedOutside: s.simulated_outside,
    locked: !!s.locked_at,
    lockedReason: s.locked_reason,
    reviewerMode: env.reviewerMode(),
    serverTime: Date.now(),
  });
});
