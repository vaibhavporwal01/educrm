import { NextResponse } from "next/server";
import { PERSONAS } from "@/lib/personas";
import { env } from "@/lib/env";

/** Demo tool. Names and a short note only, no numbers. */
export async function GET() {
  return NextResponse.json({ personas: PERSONAS.map((p) => ({ key: p.key, name: p.name, note: p.note, hasEmail: !!p.email })), reviewerMode: env.reviewerMode() }, { headers: { "Cache-Control": "no-store" } });
}
