import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const runtime = "nodejs";

/** Public. Wakes the database and says only "ok" or "waking". */
export async function GET() {
  const headers = { "Cache-Control": "no-store" };
  try {
    await Promise.race([db()`select 1`, new Promise((_, rej) => setTimeout(() => rej(new Error("connect timeout")), 4000))]);
    return NextResponse.json({ status: "ok" }, { headers });
  } catch {
    return NextResponse.json({ status: "waking" }, { status: 503, headers });
  }
}
