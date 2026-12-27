import type { Metadata } from "next";
import { BreakIn } from "@/components/BreakIn";

export const metadata: Metadata = { title: "Break-in test" };

export default function BreakInPage() {
  return <BreakIn />;
}
