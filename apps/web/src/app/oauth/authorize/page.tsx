import { createAuthorizationRequest } from "@agent-passport/core/auth/oauth";
import { getRootKeys, listRoles } from "@agent-passport/core/store";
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

  if (!clientId || !redirectUri || !codeChallenge || !resource) {
    errorMessage =
      "Missing required OAuth 2.1 + MCP parameters (client_id, redirect_uri, code_challenge, code_challenge_method=S256, resource).";
  } else {
    try {
      pending = await createAuthorizationRequest({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: responseType,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        resource,
        scope,
        state,
      });
    } catch (err) {
      errorMessage =
        err instanceof Error ? err.message : "Failed to verify CIMD client";
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-12">
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between border-b border-zinc-800 pb-4">
          <div>
            <h1 className="text-lg font-semibold text-white">
              Agent Passport Authorization
            </h1>
            <p className="text-xs text-zinc-400">
              Principal:{" "}
              <span className="font-mono text-emerald-400">
                root:{principal}
              </span>{" "}
              · MCP OAuth 2.1 + CIMD
            </p>
          </div>
          <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-[11px] font-medium text-zinc-300">
            PKCE S256
          </span>
        </div>

        {errorMessage || !pending ? (
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
            <div className="font-semibold text-red-300">
              Authorization Request Blocked
            </div>
            <p className="mt-1 text-xs leading-relaxed text-red-200/90">
              {errorMessage}
            </p>
          </div>
        ) : (
          <ConsentForm
            requestId={pending.request_id}
            clientName={pending.client_name}
            clientDomain={pending.client_domain}
            clientId={pending.client_id}
            authMethod={pending.cimd.token_endpoint_auth_method}
            resource={pending.resource}
            requestedScope={pending.scope}
            defaultRoleId={
              pending.cimd.x_agent_passport?.requested_role ?? "observer"
            }
            roles={roles}
          />
        )}
      </div>
    </main>
  );
}
