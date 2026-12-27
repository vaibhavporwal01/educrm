import type { Metadata } from "next";
import { Suspense } from "react";
import { Register } from "@/components/Register";

export const metadata: Metadata = { title: "Access register" };

export default function RegisterPage() {
  return <Suspense><Register /></Suspense>;
}
