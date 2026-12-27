import { withOffice, Refusal } from "@/lib/gate";
import { DeviceBody } from "@/lib/overview";

export const runtime = "nodejs";

/** Manager approves a waiting browser or revokes one. Revoking takes effect on that browser's next request. */
export const POST = withOffice(async (ctx) => {
  const { sql } = ctx;
  const p = DeviceBody.safeParse(ctx.body);
  if (!p.success) throw new Refusal("bad_request", { action: "change_device", detail: { reason: "bad_body" } });
  const { deviceId, action } = p.data;
  const logAction = action === "approve" ? "approve_device" : "revoke_device";
  if (action === "revoke" && deviceId === ctx.device.id) {
    throw new Refusal("bad_request", { action: logAction, detail: { reason: "own_device" } }, { message: "You can't revoke the browser you are using. Use another registered desk." });
  }
  const r = action === "approve"
    ? await sql<{ label: string }[]>`update devices set status = 'active' where id = ${deviceId} and status = 'pending' returning label`
    : await sql<{ label: string }[]>`update devices set status = 'revoked' where id = ${deviceId} and status <> 'revoked' returning label`;
  if (!r.length) throw new Refusal("not_found", { action: logAction, detail: { deviceId } });
  return { body: { ok: true, label: r[0].label }, log: { action: logAction, detail: { deviceId, label: r[0].label } } };
}, { roles: ["manager"] });
