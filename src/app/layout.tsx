import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { IBM_Plex_Sans, IBM_Plex_Sans_Devanagari } from "next/font/google";
import "./globals.css";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-plex", display: "swap" });
const plexDev = IBM_Plex_Sans_Devanagari({ subsets: ["devanagari"], weight: ["400", "500", "600"], variable: "--font-plex-dev", display: "swap" });

export const metadata: Metadata = {
  title: { default: "EduCRM", template: "%s, EduCRM" },
  description: "Admissions CRM where student numbers stay sealed, every view is recorded, and students can see who looked.",
  metadataBase: new URL(process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"),
  openGraph: { title: "EduCRM", description: "Student numbers stay sealed, even from the people who call them.", images: ["/opengraph-image.png"] },
  manifest: "/manifest.webmanifest",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#17594A" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading headers makes every page dynamic, so the CSP nonce from the proxy is applied to Next's scripts.
  await headers();
  return (
    <html lang="en" className={`${plex.variable} ${plexDev.variable}`}>
      <body>{children}</body>
    </html>
  );
}
