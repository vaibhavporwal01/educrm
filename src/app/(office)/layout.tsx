import { OfficeShell } from "@/components/OfficeShell";

// Student data never renders on the server. These pages load it through signed API calls only.
export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  return <OfficeShell>{children}</OfficeShell>;
}
