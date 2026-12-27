import type { Metadata } from "next";
import { LoginFlow } from "@/components/LoginFlow";

export const metadata: Metadata = { title: "Sign in" };

export default function Home() {
  return (
    <main className="min-h-screen grid md:grid-cols-2">
      <div className="bg-green text-white p-8 md:p-14 flex flex-col gap-10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-white.svg" alt="EduCRM" height={24} style={{ height: 24, width: "auto", alignSelf: "flex-start" }} />
        <div className="mt-auto max-w-[440px]">
          <h1 className="text-[34px] leading-[1.2] font-semibold">Student numbers stay sealed, even from the people who call them.</h1>
          <p className="mt-3">Opens only on registered office devices. Every view is recorded, and students can see who looked.</p>
        </div>
      </div>
      <div className="grid place-items-center p-8 bg-paper">
        <LoginFlow />
      </div>
    </main>
  );
}
