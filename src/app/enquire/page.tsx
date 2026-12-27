import type { Metadata } from "next";
import { Enquire } from "@/components/Enquire";

export const metadata: Metadata = { title: { absolute: "Talk to a counsellor, Northfield Business School" } };

export default function EnquirePage() {
  return <Enquire />;
}
