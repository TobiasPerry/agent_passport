import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import {
  COOKIE,
  SSO_COOKIE,
  SSO_STATE_COOKIE,
  createSsoStateCookie,
  getSsoConfig,
  safeRedirectPath,
  type SsoProvider,
} from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function resolveOrigin(request: Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;

  const url = new URL(request.url);
  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  if (forwardedHost) {
    const proto = forwardedProto === "http" || forwardedProto === "https" ? forwardedProto : url.protocol.replace(":", "");
    return `${proto}://${forwardedHost}`;
  }
  return url.origin;
}

function isAllowedEndpointUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    if (
      process.env.NODE_ENV !== "production" &&
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function clearAuthCookies(res: NextResponse) {
  const secure = process.env.NODE_ENV === "production";
  res.cookies.set(SSO_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  res.cookies.set(COOKIE, "", {
    httpOnly: true,
    sameSite: "strict",
    secure,
    path: "/",
    maxAge: 0,
  });
  res.cookies.set(SSO_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
}

async function discoverOidcAuthorizationEndpoint(issuer: string): Promise<string> {
  const discoveryUrl = `${issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`;
  if (!isAllowedEndpointUrl(discoveryUrl)) {
    throw new Error("OIDC_ISSUER must be a valid HTTPS URL");
  }
  const res = await fetch(discoveryUrl, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed with HTTP ${res.status}`);
  }
  const doc = (await res.json()) as {
    authorization_endpoint?: unknown;
    token_endpoint?: unknown;
  };
  if (
    typeof doc.authorization_endpoint !== "string" ||
    !isAllowedEndpointUrl(doc.authorization_endpoint)
  ) {
    throw new Error("OIDC discovery document missing valid authorization_endpoint");
  }
  if (typeof doc.token_endpoint !== "string" || !isAllowedEndpointUrl(doc.token_endpoint)) {
    throw new Error("OIDC discovery document missing valid token_endpoint");
  }
  return doc.authorization_endpoint;
}

export const GET = withAuthority(async function GET(request: Request) {
  const url = new URL(request.url);
  const action = url.searchParams.get("action")?.trim().toLowerCase();

  if (action === "logout") {
    const res = new NextResponse(null, {
      status: 302,
      headers: { Location: "/login" },
    });
    clearAuthCookies(res);
    return res;
  }

  const config = getSsoConfig();
  const rawProvider = url.searchParams.get("provider")?.trim().toLowerCase();
  let provider: SsoProvider | undefined;
  if (rawProvider === "github" || rawProvider === "oidc") {
    provider = rawProvider;
  } else if (!rawProvider) {
    if (config.github && !config.oidc) provider = "github";
    else if (config.oidc && !config.github) provider = "oidc";
  }

  if (!provider) {
    return NextResponse.json(
      {
        error: "Specify a valid SSO provider via ?provider=github or ?provider=oidc",
        configured_providers: [
          ...(config.github ? ["github"] : []),
          ...(config.oidc ? ["oidc"] : []),
        ],
      },
      { status: 400 }
    );
  }

  if (provider === "github" && !config.github) {
    return NextResponse.json(
      {
        error: "GitHub OAuth SSO is not configured",
        provider: "github",
        required_env: ["GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET"],
      },
      { status: 501 }
    );
  }

  if (provider === "oidc" && !config.oidc) {
    return NextResponse.json(
      {
        error: "Generic OIDC SSO is not configured",
        provider: "oidc",
        required_env: ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"],
      },
      { status: 501 }
    );
  }

  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const origin = resolveOrigin(request);
  const redirectUri = `${origin}/api/auth/sso/callback`;
  const next = safeRedirectPath(url.searchParams.get("next"));

  let authorizeUrl: URL;
  try {
    if (provider === "github") {
      authorizeUrl = new URL("https://github.com/login/oauth/authorize");
      authorizeUrl.searchParams.set("client_id", process.env.GITHUB_OAUTH_CLIENT_ID!.trim());
      authorizeUrl.searchParams.set("redirect_uri", redirectUri);
      authorizeUrl.searchParams.set("scope", "read:user user:email");
      authorizeUrl.searchParams.set("state", state);
      authorizeUrl.searchParams.set("code_challenge", codeChallenge);
      authorizeUrl.searchParams.set("code_challenge_method", "S256");
    } else {
      const authEndpoint = await discoverOidcAuthorizationEndpoint(config.oidcIssuer!);
      authorizeUrl = new URL(authEndpoint);
      authorizeUrl.searchParams.set("response_type", "code");
      authorizeUrl.searchParams.set("client_id", process.env.OIDC_CLIENT_ID!.trim());
      authorizeUrl.searchParams.set("redirect_uri", redirectUri);
      authorizeUrl.searchParams.set(
        "scope",
        process.env.OIDC_SCOPES?.trim() || "openid email profile"
      );
      authorizeUrl.searchParams.set("state", state);
      authorizeUrl.searchParams.set("code_challenge", codeChallenge);
      authorizeUrl.searchParams.set("code_challenge_method", "S256");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to initialize SSO flow";
    return NextResponse.json({ error: message }, { status: 502 });
  }

  const stateCookieValue = createSsoStateCookie({
    state,
    code_verifier: codeVerifier,
    provider,
    next,
    redirect_uri: redirectUri,
  });

  const res = NextResponse.redirect(authorizeUrl.toString(), { status: 302 });
  res.cookies.set(SSO_STATE_COOKIE, stateCookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return res;
});

export const POST = withAuthority(async function POST(request: Request) {
  const url = new URL(request.url);
  let action = url.searchParams.get("action")?.trim().toLowerCase();
  if (!action) {
    try {
      const form = await request.formData();
      action = String(form.get("action") ?? "").trim().toLowerCase();
    } catch {
      /* ignore non-form body */
    }
  }

  if (action !== "logout") {
    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  }

  const res = new NextResponse(null, {
    status: 303,
    headers: { Location: "/login" },
  });
  clearAuthCookies(res);
  return res;
});
