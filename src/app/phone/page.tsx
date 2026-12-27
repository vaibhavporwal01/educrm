import type { Metadata } from "next";
import { PhoneSim } from "@/components/PhoneSim";

export const metadata: Metadata = { title: "Student phone, demo tool" };

export default function PhonePage() {
  return <PhoneSim />;
}
