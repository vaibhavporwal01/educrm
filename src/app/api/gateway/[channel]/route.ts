import type { NextRequest } from "next/server";
import { handleGateway } from "@/lib/gateway/handle";

export const runtime = "nodejs";

/** Provider webhooks. Each channel checks its own signature over the raw body. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ channel: string }> }) {
  const { channel } = await ctx.params;
  return handleGateway(channel, req);
}
