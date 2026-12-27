import { withOffice, Refusal } from "@/lib/gate";

export const runtime = "nodejs";

// Any office address that doesn't exist (an export or download URL, say) still goes through the gate and is recorded.
const refuse = withOffice<{ rest: string[] }>(async (ctx, { rest }) => {
  const path = "/" + (rest ?? []).join("/");
  const wanted = /export|download|dump|csv|all/i.test(path);
  throw new Refusal("not_found", { action: wanted ? "tried_to_download_list" : "unknown_office_route", detail: { path: path.slice(0, 100) } });
});
export const GET = refuse;
export const POST = refuse;
