import { cookies } from "next/headers";
import { identifyHuman } from "@agent-passport/core/auth/identify";
import { getHuman } from "@agent-passport/core/store";
import { syncAuthority } from "@/lib/authority";
import {
  COOKIE,
  SSO_COOKIE,
  getSsoConfig,
  verifySsoSessionCookie,
} from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const primaryButton =
  "flex h-[46px] items-center justify-center rounded-[10px] bg-ink px-5 text-[15px] font-semibold text-on-ink hover:bg-ink-2";
const secondaryButton =
  "flex h-[46px] items-center justify-center gap-2 rounded-[10px] border border-line bg-canvas px-5 text-[15px] font-semibold text-ink hover:bg-surface";

const SSO_ERROR_MESSAGES: Record<string, string> = {
  provider_denied: "Sign-in was canceled at your identity provider.",
  missing_params: "The SSO callback was missing required authorization parameters.",
  invalid_state: "Your SSO login session expired or failed CSRF verification. Try again.",
  not_configured: "That SSO provider is not configured on this server.",
  exchange_failed: "Could not complete token exchange with your identity provider.",
  not_allowed: "Your account is not on this server's SSO allowlist.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ wrong?: string; next?: string; sso_error?: string }>;
}) {
  await syncAuthority().catch(() => {}); // the sign-in form must still show when storage is down
  const cookieStore = await cookies();
  const ssoSession = verifySsoSessionCookie(cookieStore.get(SSO_COOKIE)?.value);
  const keyPerson = identifyHuman(cookieStore.get(COOKIE)?.value);
  const signedInName = ssoSession
    ? ssoSession.display_name
    : keyPerson
      ? (getHuman(keyPerson.principal_id)?.display_name ?? keyPerson.principal_id)
      : undefined;
  const isSignedIn = Boolean(signedInName);
  const ssoConfig = getSsoConfig();

  const { wrong, next, sso_error } = await searchParams;
  const nextQuery = next ? `&next=${encodeURIComponent(next)}` : "";
  const ssoErrorMessage = sso_error
    ? (SSO_ERROR_MESSAGES[sso_error] ?? "SSO sign-in could not be completed.")
    : undefined;

  return (
    <main className="mx-auto flex min-h-screen max-w-[420px] flex-col justify-center gap-6 bg-canvas px-6 text-ink">
      <a
        href="/"
        className="w-fit font-mono text-[12px] tracking-[0.06em] text-muted transition-colors hover:text-ink"
      >
        ← AGENT PASSPORT
      </a>
      <div className="flex flex-col gap-2">
        <h1 className="text-[34px] font-semibold leading-[1.1] tracking-[-0.03em]">
          {isSignedIn ? `Signed in as ${signedInName}` : "Sign in"}
        </h1>
        <p className="text-[15px] leading-6 text-muted">
          {isSignedIn
            ? ssoSession
              ? `Signed in via ${ssoSession.provider === "github" ? "GitHub" : "OIDC SSO"}. What you approve, revoke or change is recorded under your name.`
              : "What you approve, revoke or change is recorded under your name."
            : "Mission Control needs a signed-in person. Use SSO or your key from HUMAN_KEYS (or the terminal running the server)."}
        </p>
      </div>

      {!isSignedIn && ssoErrorMessage && (
        <p role="alert" className="rounded-[10px] border border-block-line bg-block-soft px-3.5 py-2.5 text-[14px] text-block">
          {ssoErrorMessage}
        </p>
      )}

      {!isSignedIn && ssoConfig.anyEnabled && (
        <div className="flex flex-col gap-2.5">
          {ssoConfig.github && (
            <a
              href={`/api/auth/sso?provider=github${nextQuery}`}
              className={primaryButton}
            >
              Continue with GitHub
            </a>
          )}
          {ssoConfig.oidc && (
            <a
              href={`/api/auth/sso?provider=oidc${nextQuery}`}
              className={ssoConfig.github ? secondaryButton : primaryButton}
            >
              Continue with SSO (OIDC)
            </a>
          )}
          <div className="my-1 flex items-center gap-3 text-[12px] text-muted">
            <span className="h-px flex-1 bg-line" />
            <span>or sign in with a local key</span>
            <span className="h-px flex-1 bg-line" />
          </div>
        </div>
      )}

      {isSignedIn ? (
        <form method="post" action="/api/auth/sso?action=logout" className="flex flex-col gap-3">
          <button type="submit" className={primaryButton}>
            Sign out
          </button>
        </form>
      ) : (
        <form method="post" action="/api/session" className="flex flex-col gap-3">
          {next && <input type="hidden" name="next" value={next} />}
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold">
            Your key
            <input
              name="key"
              type="password"
              required
              autoFocus={!ssoConfig.anyEnabled}
              autoComplete="current-password"
              aria-invalid={Boolean(wrong)}
              className="h-[46px] rounded-[10px] border border-line bg-canvas px-3.5 font-mono text-[14px] font-normal"
            />
          </label>
          {wrong && (
            <p role="alert" className="text-[14px] text-block">
              That key doesn&apos;t belong to anyone here.
            </p>
          )}
          <button
            type="submit"
            className={ssoConfig.anyEnabled ? secondaryButton : primaryButton}
          >
            Sign in
          </button>
        </form>
      )}

      {!isSignedIn && !ssoConfig.anyEnabled && (
        <p className="text-[12px] leading-5 text-muted">
          GitHub &amp; OIDC SSO supported — set{" "}
          <code className="font-mono text-ink">GITHUB_OAUTH_CLIENT_ID</code>/
          <code className="font-mono text-ink">SECRET</code> or{" "}
          <code className="font-mono text-ink">OIDC_ISSUER</code>/
          <code className="font-mono text-ink">CLIENT_ID</code>/
          <code className="font-mono text-ink">SECRET</code> to enable one-click sign-in.
        </p>
      )}

      {isSignedIn && (
        <a href="/passports" className="text-[14px] text-muted underline underline-offset-2 hover:text-ink">
          Back to Mission Control
        </a>
      )}
    </main>
  );
}
