import { cookies } from "next/headers";
import { identifyHuman } from "@agent-passport/core/auth/identify";
import { getHuman } from "@agent-passport/core/store";
import { COOKIE } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const button = "flex h-[46px] items-center justify-center rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ wrong?: string; next?: string }> }) {
  const person = identifyHuman((await cookies()).get(COOKIE)?.value);
  const { wrong, next } = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-[420px] flex-col justify-center gap-6 bg-canvas px-6 text-ink">
      <div className="flex flex-col gap-2">
        <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.03em]">
          {person ? `Signed in as ${getHuman(person.principal_id)?.display_name}` : "Sign in"}
        </h1>
        <p className="text-[15px] leading-6 text-muted">
          {person
            ? "What you approve, revoke or change is recorded under your name."
            : "Mission Control needs a signed-in person. Your key is in HUMAN_KEYS, or in the terminal running the server."}
        </p>
      </div>
      <form method="post" action="/api/session" className="flex flex-col gap-3">
        {!person && next && <input type="hidden" name="next" value={next} />}
        {!person && (
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            Your key
            <input
              name="key"
              type="password"
              required
              autoFocus
              autoComplete="current-password"
              aria-invalid={Boolean(wrong)}
              className="h-[46px] rounded-[10px] border border-line bg-canvas px-3.5 font-mono text-[14px] font-normal"
            />
          </label>
        )}
        {wrong && !person && (
          <p role="alert" className="text-[14px] text-block">
            That key doesn&apos;t belong to anyone here.
          </p>
        )}
        <button type="submit" className={button}>
          {person ? "Sign out" : "Sign in"}
        </button>
      </form>
      {person && (
        <a href="/passports" className="text-[14px] text-muted underline underline-offset-2">
          Back to Mission Control
        </a>
      )}
    </main>
  );
}
