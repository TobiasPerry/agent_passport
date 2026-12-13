import Link from "next/link";
import { Globe } from "lucide-react";
import { PassportCover } from "@/components/passports/PassportCover";

export default function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="h-14 border-b border-line bg-canvas">
        <div className="mx-auto flex h-full max-w-[1120px] items-center justify-between px-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 text-ink transition-opacity hover:opacity-80"
          >
            <span className="flex h-[26px] w-[22px] items-center justify-center rounded-[4px] bg-ink">
              <Globe className="h-3.5 w-3.5 text-on-ink" strokeWidth={1.5} />
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.015em]">
              Agent Passport
            </span>
          </Link>

          <nav aria-label="Primary" className="flex items-center gap-2.5">
            <Link
              href="/docs"
              className="inline-flex h-8 items-center rounded-[7px] px-3 text-[13.5px] font-medium text-muted transition-colors hover:bg-surface hover:text-ink"
            >
              Docs
            </Link>
            <Link
              href="/passports"
              className="inline-flex h-8 items-center rounded-[7px] bg-ink px-3.5 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2"
            >
              Mission Control
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-6 py-16 sm:py-20">
        <section className="mx-auto grid w-full max-w-[1000px] items-center gap-14 md:grid-cols-[minmax(0,1.1fr)_auto] md:gap-20">
          <div className="max-w-[520px]">
            <h1 className="text-[42px] font-bold leading-[1.05] tracking-[-0.038em] text-ink sm:text-[54px] [text-wrap:balance]">
              Least-privilege passports for AI agents
              <span className="ml-3 inline-flex align-middle rounded-full bg-[#e8f1ff] px-3 py-1 text-[13px] font-medium tracking-normal text-[#175cd3]">
                Headless
              </span>
            </h1>

            <p className="mt-6 max-w-[42ch] text-[17px] leading-[1.6] text-muted">
              Scoped credentials, runtime policy enforcement, and one-tap
              revocation for your team and its AI agents.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/passports"
                className="inline-flex h-10 items-center rounded-[8px] bg-ink px-4 text-[14px] font-medium text-on-ink transition-colors hover:bg-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                Open Mission Control
              </Link>
              <Link
                href="/docs"
                className="inline-flex h-10 items-center rounded-[8px] border border-line bg-canvas px-4 text-[14px] font-medium text-ink transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                Read the docs
              </Link>
            </div>
          </div>

          <div className="flex justify-center md:justify-end">
            <Link
              href="/passports"
              aria-label="Open Mission Control Passports"
              className="group block rounded-[20px] transition-transform duration-300 ease-out hover:-translate-y-1.5 focus-visible:outline-2 focus-visible:outline-offset-8 focus-visible:outline-ink"
            >
              <PassportCover
                agentId="muse"
                displayName="Muse"
                number="AP-2026-0194"
                state="valid"
                width={264}
              />
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
