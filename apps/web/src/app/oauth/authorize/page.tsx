import { headers } from "next/headers";
import { createAuthorizationRequest } from "@agent-passport/core/auth/oauth";
import { getRootKeys, listRoles } from "@agent-passport/core/store";
import { saveAuthority, syncAuthority } from "@/lib/authority";
import { allowLocalhostCimd } from "@/lib/origin";
import { ConsentForm } from "./ConsentForm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface AuthorizePageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstParam(val: string | string[] | undefined): string {
  if (Array.isArray(val)) return val[0] ?? "";
  return val ?? "";
}

export default async function OAuthAuthorizePage({
  searchParams,
}: AuthorizePageProps) {
  const params = await searchParams;
  await syncAuthority(); // this page reads and writes state like a route does
  const clientId = firstParam(params.client_id);
  const redirectUri = firstParam(params.redirect_uri);
  const responseType = firstParam(params.response_type) || "code";
  const codeChallenge = firstParam(params.code_challenge);
  const codeChallengeMethod = firstParam(params.code_challenge_method);
  const resource = firstParam(params.resource);
  const scope = firstParam(params.scope) || undefined;
  const state = firstParam(params.state) || undefined;

  const principal = getRootKeys().principal;
  const roles = listRoles();

  let errorMessage: string | null = null;
  let pending: Awaited<ReturnType<typeof createAuthorizationRequest>> | null =
    null;

  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "localhost:3000";
  const proto = hdrs.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https");
  const requestOrigin = `${proto}://${host}`;

  if (!clientId || !redirectUri || !codeChallenge || !resource) {
    errorMessage =
      "Missing required OAuth 2.1 + MCP parameters (client_id, redirect_uri, code_challenge, code_challenge_method=S256, resource).";
  } else {
    try {
      pending = await createAuthorizationRequest(
        {
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: responseType,
          code_challenge: codeChallenge,
          code_challenge_method: codeChallengeMethod,
          resource,
          scope,
          state,
        },
        { allowLocalhost: allowLocalhostCimd(requestOrigin) }
      );
      await saveAuthority();
    } catch (err) {
      errorMessage =
        err instanceof Error ? err.message : "Failed to verify CIMD client";
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center bg-canvas px-6 py-12 text-ink">
      <div className="rounded-[18px] border border-line bg-canvas p-6 shadow-[0_20px_50px_-24px_rgba(11,11,12,0.18)]">
        <div className="mb-5 flex items-center justify-between border-b border-line pb-4">
          <div>
            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
              Agent Passport Authorization
            </h1>
            <p className="mt-0.5 text-[12.5px] text-muted">
              Principal:{" "}
              <span className="font-mono font-medium text-ink">
                root:{principal}
              </span>{" "}
              · MCP OAuth 2.1 + CIMD
            </p>
          </div>
          <span className="rounded-full border border-line bg-surface px-2.5 py-1 font-mono text-[11px] font-medium text-muted">
            PKCE S256
          </span>
        </div>

        {errorMessage || !pending ? (
          <div className="rounded-[12px] border border-block-line bg-block-soft p-4 text-[13.5px] text-block">
            <div className="font-semibold">Authorization Request Blocked</div>
            <p className="mt-1 text-[12.5px] leading-relaxed">{errorMessage}</p>
          </div>
        ) : (
          <ConsentForm
            requestId={pending.request_id}
            consentToken={pending.consent_token}
            isDcr={Boolean(pending.is_dcr)}
            clientName={pending.client_name}
            clientDomain={pending.client_domain}
            clientId={pending.client_id}
            authMethod={pending.cimd.token_endpoint_auth_method}
            resource={pending.resource}
            requestedScope={pending.scope}
            defaultRoleId={
              pending.cimd.x_agent_passport?.requested_role ?? "observer"
            }
            roles={roles.filter(
              (r) => (r.mode ?? "grant") === "grant" && !r.principal_types?.every((p) => p === "human")
            )}
          />
        )}
      </div>
    </main>
  );
}
