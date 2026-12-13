import { NextResponse } from "next/server";
import { z } from "zod";
import {
  approveAuthorizationRequest,
  buildDenyRedirectUrl,
  createAuthorizationRequest,
  getPendingAuthorizationRequest,
} from "@agent-passport/core/auth/oauth";
import { getOAuthStore } from "@agent-passport/core/store";
import { allowLocalhostCimd, getRequestOrigin, isLocalOrigin } from "@/lib/origin";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CreateSchema = z.object({
  action: z.literal("create"),
  client_id: z.string().url(),
  redirect_uri: z.string().url(),
  response_type: z.string().default("code"),
  code_challenge: z.string().min(43),
  code_challenge_method: z.string().default("S256"),
  resource: z.string().min(1),
  scope: z.string().optional(),
  state: z.string().optional(),
});

const ApproveSchema = z.object({
  action: z.literal("approve"),
  request_id: z.string().min(1),
  role_id: z.string().min(1).optional(),
  mandate_intent: z.string().max(500).optional(),
  consent_token: z.string().min(1).optional(),
});

const DenySchema = z.object({
  action: z.literal("deny"),
  request_id: z.string().min(1),
});

export const POST = withAuthority(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "invalid_request", error_description: "Invalid JSON body" },
      { status: 400 }
    );
  }

  const action =
    body && typeof body === "object"
      ? (body as { action?: unknown }).action
      : undefined;

  const origin = getRequestOrigin(request);
  const cimdOptions = { allowLocalhost: allowLocalhostCimd(origin) };

  try {
    if (action === "create") {
      const parsed = CreateSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: "invalid_request",
            error_description: parsed.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; "),
          },
          { status: 400 }
        );
      }
      const pending = await createAuthorizationRequest(parsed.data, cimdOptions);
      return NextResponse.json({
        request_id: pending.request_id,
        client_id: pending.client_id,
        client_name: pending.client_name,
        client_domain: pending.client_domain,
        redirect_uri: pending.redirect_uri,
        resource: pending.resource,
        scope: pending.scope,
        auth_method: pending.cimd.token_endpoint_auth_method,
        is_dcr: Boolean(pending.is_dcr),
        requested_role: pending.cimd.x_agent_passport?.requested_role,
      });
    }

    if (action === "approve") {
      const parsed = ApproveSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: "invalid_request",
            error_description: "Invalid approval payload",
          },
          { status: 400 }
        );
      }
      const person = requireHuman(request, "agent:manage");
      if (person instanceof NextResponse) return person;
      const configuredAdminKey = process.env.ADMIN_API_KEY?.trim();
      const providedAdminKey =
        request.headers.get("x-agent-passport-admin-key")?.trim() ?? "";
      const hasAdminKey = Boolean(
        configuredAdminKey && providedAdminKey === configuredAdminKey
      );
      const requireConsentToken =
        !hasAdminKey && (!isLocalOrigin(origin) || Boolean(configuredAdminKey));

      const result = approveAuthorizationRequest({
        principal_id: person.principal_id,
        request_id: parsed.data.request_id,
        role_id: parsed.data.role_id,
        mandate_intent: parsed.data.mandate_intent,
        consent_token: parsed.data.consent_token,
        require_consent_token: requireConsentToken,
      });
      return NextResponse.json(result);
    }

    if (action === "deny") {
      const parsed = DenySchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "invalid_request", error_description: "Missing request_id" },
          { status: 400 }
        );
      }
      const person = requireHuman(request, "agent:manage");
      if (person instanceof NextResponse) return person;
      const pending = getPendingAuthorizationRequest(parsed.data.request_id);
      if (!pending) {
        return NextResponse.json(
          {
            error: "invalid_request",
            error_description: "Authorization request not found or expired",
          },
          { status: 404 }
        );
      }
      getOAuthStore().pendingRequests.delete(pending.request_id);
      logChange(person, "oauth:refuse_agent", pending.client_id, `Refused to connect '${pending.client_name}' (${pending.client_domain})`);
      return NextResponse.json({
        redirect_url: buildDenyRedirectUrl(pending),
      });
    }

    return NextResponse.json(
      {
        error: "invalid_request",
        error_description: "Expected action: 'create' | 'approve' | 'deny'",
      },
      { status: 400 }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Authorization request failed";
    return NextResponse.json(
      { error: "invalid_request", error_description: message },
      { status: 400 }
    );
  }
});
