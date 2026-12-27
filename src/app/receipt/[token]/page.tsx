import type { Metadata } from "next";
import { Receipt } from "@/components/Receipt";

export const metadata: Metadata = { title: { absolute: "Who opened your details, Northfield Business School" }, robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <Receipt token={token} />;
}
