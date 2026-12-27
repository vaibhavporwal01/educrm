import type { Metadata } from "next";
import { Suspense } from "react";
import { Students } from "@/components/Students";

export const metadata: Metadata = { title: "Students" };

export default function StudentsPage() {
  return <Suspense><Students /></Suspense>;
}
