import type { Metadata } from "next";
import { WalkIn } from "@/components/WalkIn";

export const metadata: Metadata = { title: "Walk-in" };

export default function WalkInPage() {
  return <WalkIn />;
}
