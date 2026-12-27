import type { Metadata } from "next";
import { LoginFlow } from "@/components/LoginFlow";
import { SignInExample } from "@/components/SignInExample";

export const metadata: Metadata = { title: "Sign in" };

const HEADLINE = "Student numbers stay sealed, even from the people who call them.";

export default function Home() {
  return (
    <main className="min-h-screen flex flex-col min-[900px]:grid min-[900px]:grid-cols-2">
      {/* Under 900px: a short header with the logo and headline. */}
      <header className="bg-green text-white px-6 py-6 min-[900px]:hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo-white.svg" alt="EduCRM" style={{ height: 22, width: "auto" }} />
        <p className="mt-4 text-[20px] leading-[1.25] font-semibold max-w-[420px]">{HEADLINE}</p>
      </header>

      {/* 900px and wider: logo, a real example, then the headline, centred as one block so the panel has no empty gap. */}
      <div className="hidden min-[900px]:flex bg-green text-white px-12 py-12">
        <div className="m-auto w-full max-w-[480px] min-[1600px]:max-w-[600px] flex flex-col gap-12 min-[1600px]:gap-16">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-white.svg" alt="EduCRM" className="h-[26px] min-[1600px]:h-[32px]" style={{ width: "auto", alignSelf: "flex-start" }} />
          <SignInExample />
          <div>
            <h1 className="text-[34px] min-[1600px]:text-[44px] leading-[1.2] font-semibold">{HEADLINE}</h1>
            <p className="mt-4 text-[15px] min-[1600px]:text-[18px] leading-[1.5]">Opens only on registered office devices. Every view is recorded, and students can see who looked.</p>
          </div>
        </div>
      </div>

      <div className="flex-1 grid justify-items-center content-start px-6 pt-8 pb-10 min-[900px]:content-center min-[900px]:p-8 bg-paper">
        <LoginFlow />
      </div>
    </main>
  );
}
