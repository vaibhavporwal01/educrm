import type { Metadata } from "next";
import { Suspense } from "react";
import { Desk } from "@/components/Desk";

export const metadata: Metadata = { title: "My desk" };

export default function DeskPage() {
  return <Suspense><Desk /></Suspense>;
}
