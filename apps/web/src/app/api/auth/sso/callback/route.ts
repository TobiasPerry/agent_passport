import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getHuman, getRolesMap } from "@agent-passport/core/store";
import {
  COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SSO_COOKIE,
  SSO_STATE_COOKIE,
  createSsoSessionCookie,
  getSsoConfig,
  readCookie,
  safeRedirectPath,
  verifySsoStateCookie,
  type SsoProvider,
} from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface ResolvedIdentity {
  login: string;
  displayName: string;
  email?: string;
}

function redirectLoginError(code: string): NextResponse {
  const res = new NextResponse(null, {
    status: 302,
    headers: { Location: `/login?sso_error=${encodeURIComponent(code)}` },
  });
  res.cookies.set(SSO_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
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

function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function decodeJwtPayload(jwt: string | undefined): Record<string, unknown> | undefined {
  if (!jwt) return undefined;
  const parts = jwt.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

async function exchangeGitHub(params: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<ResolvedIdentity> {
  const clientId = process.env.GITHUB_OAUTH_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_OAUTH_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("GitHub OAuth is not configured");
  }

  const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code: params.code,
      redirect_uri: params.redirectUri,
      code_verifier: params.codeVerifier,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenRes.ok) {
    throw new Error(`GitHub token exchange failed (HTTP ${tokenRes.status})`);
  }
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenData.access_token) {
    throw new Error(tokenData.error_description ?? tokenData.error ?? "Missing GitHub access_token");
  }

  const ghHeaders = {
    Authorization: `Bearer ${tokenData.access_token}`,
    Accept: "application/vnd.github+json",
    "User-Agent": "agent-passport",
  };

  const userRes = await fetch("https://api.github.com/user", {
    headers: ghHeaders,
    signal: AbortSignal.timeout(10_000),
  });
  if (!userRes.ok) {
    throw new Error(`GitHub user profile fetch failed (HTTP ${userRes.status})`);
  }
  const user = (await userRes.json()) as {
    login?: string;
    name?: string | null;
    email?: string | null;
  };
  if (!user.login) {
    throw new Error("GitHub user response missing login");
  }

  let email: string | undefined;
  try {
    const emailsRes = await fetch("https://api.github.com/user/emails", {
      headers: ghHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (emailsRes.ok) {
      const emails = (await emailsRes.json()) as Array<{
        email?: string;
        primary?: boolean;
        verified?: boolean;
      }>;
      const primaryVerified = emails.find((e) => e.primary && e.verified && e.email);
      const anyVerified = emails.find((e) => e.verified && e.email);
      email = primaryVerified?.email ?? anyVerified?.email;
    }
  } catch {
    /* fallback to user.email below */
  }
  if (!email && typeof user.email === "string" && user.email.trim()) {
    email = user.email.trim();
  }

  return {
    login: user.login,
    displayName: user.name?.trim() || user.login,
    email: email?.toLowerCase(),
  };
}

async function exchangeOidc(params: {
  issuer: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<ResolvedIdentity> {
  const clientId = process.env.OIDC_CLIENT_ID?.trim();
  const clientSecret = process.env.OIDC_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new Error("OIDC SSO is not configured");
  }

  const normalizedIssuer = params.issuer.replace(/\/+$/, "");
  const discoveryRes = await fetch(`${normalizedIssuer}/.well-known/openid-configuration`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!discoveryRes.ok) {
    throw new Error(`OIDC discovery failed (HTTP ${discoveryRes.status})`);
  }
  const doc = (await discoveryRes.json()) as {
    token_endpoint?: string;
    userinfo_endpoint?: string;
  };
  if (!doc.token_endpoint || !isAllowedEndpointUrl(doc.token_endpoint)) {
    throw new Error("OIDC discovery missing valid token_endpoint");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
    code_verifier: params.codeVerifier,
  });

  const tokenRes = await fetch(doc.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  if (!tokenRes.ok) {
    throw new Error(`OIDC token exchange failed (HTTP ${tokenRes.status})`);
  }
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    id_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenData.access_token && !tokenData.id_token) {
    throw new Error(tokenData.error_description ?? tokenData.error ?? "Missing OIDC tokens");
  }

  const idClaims = decodeJwtPayload(tokenData.id_token);
  if (idClaims) {
    const claimIss = typeof idClaims.iss === "string" ? idClaims.iss.replace(/\/+$/, "") : undefined;
    if (claimIss && claimIss !== normalizedIssuer) {
      throw new Error("OIDC id_token issuer mismatch");
    }
    const aud = idClaims.aud;
    const audOk =
      aud === undefined ||
      aud === clientId ||
      (Array.isArray(aud) && aud.includes(clientId));
    if (!audOk) {
      throw new Error("OIDC id_token audience mismatch");
    }
  }

  let userinfo: Record<string, unknown> = {};
  if (
    tokenData.access_token &&
    doc.userinfo_endpoint &&
    isAllowedEndpointUrl(doc.userinfo_endpoint)
  ) {
    try {
      const uiRes = await fetch(doc.userinfo_endpoint, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (uiRes.ok) {
        const parsed = (await uiRes.json()) as Record<string, unknown>;
        if (parsed && typeof parsed === "object") {
          userinfo = parsed;
        }
      }
    } catch {
      /* fall back to id_token claims */
    }
  }

  const claims: Record<string, unknown> = { ...(idClaims ?? {}), ...userinfo };
  const email =
    typeof claims.email === "string" && claims.email.trim()
      ? claims.email.trim().toLowerCase()
      : undefined;
  const preferredUsername =
    typeof claims.preferred_username === "string" && claims.preferred_username.trim()
      ? claims.preferred_username.trim()
      : undefined;
  const sub = typeof claims.sub === "string" ? claims.sub.trim() : undefined;
  const name =
    typeof claims.name === "string" && claims.name.trim() ? claims.name.trim() : undefined;

  const login = preferredUsername ?? (email ? email.split("@")[0] : undefined) ?? sub;
  if (!login) {
    throw new Error("OIDC provider did not return sub, email, or preferred_username");
  }

  return {
    login,
    displayName: name ?? preferredUsername ?? email ?? login,
    email,
  };
}

function isAllowedByAllowlist(provider: SsoProvider, identity: ResolvedIdentity): boolean {
  const allowedEmails = parseCsvList(process.env.SSO_ALLOWED_EMAILS);
  const allowedGithubUsers =
    provider === "github" ? parseCsvList(process.env.SSO_ALLOWED_GITHUB_USERS) : [];

  if (allowedEmails.length === 0 && allowedGithubUsers.length === 0) {
    return true;
  }

  const emailMatched =
    allowedEmails.length > 0 &&
    Boolean(identity.email && allowedEmails.includes(identity.email.toLowerCase()));
  const githubMatched =
    allowedGithubUsers.length > 0 &&
    allowedGithubUsers.includes(identity.login.toLowerCase());

  return emailMatched || githubMatched;
}

function mapPrincipal(identity: ResolvedIdentity): {
  principal_id: string;
  display_name: string;
  role_ids: string[];
} {
  const slug =
    identity.login
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "") || "user";
  const candidateId = `human:${slug}`;
  const exactHuman = getHuman(candidateId);
  if (exactHuman && exactHuman.status === "ACTIVE") {
    return {
      principal_id: exactHuman.principal_id,
      display_name: identity.displayName || exactHuman.display_name,
      role_ids: exactHuman.role_ids,
    };
  }

  const defaultPrincipalId = process.env.SSO_DEFAULT_PRINCIPAL_ID?.trim();
  if (defaultPrincipalId) {
    const mapped = getHuman(defaultPrincipalId);
    if (mapped && mapped.status === "ACTIVE") {
      return {
        principal_id: mapped.principal_id,
        display_name: identity.displayName || mapped.display_name,
        role_ids: mapped.role_ids,
      };
    }
  }

  const rolesMap = getRolesMap();
  const configuredRoles = parseCsvList(process.env.SSO_DEFAULT_ROLES).filter((r) =>
    rolesMap.has(r)
  );
  const role_ids = configuredRoles.length > 0 ? configuredRoles : ["human_admin"];

  return {
    principal_id: candidateId,
    display_name: identity.displayName,
    role_ids,
  };
}

export const GET = withAuthority(async function GET(request: Request) {
  const url = new URL(request.url);
  const providerError = url.searchParams.get("error");
  if (providerError) {
    return redirectLoginError("provider_denied");
  }

  const code = url.searchParams.get("code")?.trim();
  const state = url.searchParams.get("state")?.trim();
  if (!code || !state) {
    return redirectLoginError("missing_params");
  }

  const statePayload = verifySsoStateCookie(readCookie(request, SSO_STATE_COOKIE));
  if (!statePayload || !constantTimeEquals(statePayload.state, state)) {
    return redirectLoginError("invalid_state");
  }

  const config = getSsoConfig();
  let identity: ResolvedIdentity;
  try {
    if (statePayload.provider === "github") {
      if (!config.github) return redirectLoginError("not_configured");
      identity = await exchangeGitHub({
        code,
        redirectUri: statePayload.redirect_uri,
        codeVerifier: statePayload.code_verifier,
      });
    } else {
      if (!config.oidc || !config.oidcIssuer) return redirectLoginError("not_configured");
      identity = await exchangeOidc({
        issuer: config.oidcIssuer,
        code,
        redirectUri: statePayload.redirect_uri,
        codeVerifier: statePayload.code_verifier,
      });
    }
  } catch {
    return redirectLoginError("exchange_failed");
  }

  if (!isAllowedByAllowlist(statePayload.provider, identity)) {
    return redirectLoginError("not_allowed");
  }

  const mapped = mapPrincipal(identity);
  const sessionToken = createSsoSessionCookie({
    principal_id: mapped.principal_id,
    display_name: mapped.display_name,
    role_ids: mapped.role_ids,
    provider: statePayload.provider,
  });

  const secure = process.env.NODE_ENV === "production";
  const destination = safeRedirectPath(statePayload.next);
  const res = new NextResponse(null, {
    status: 302,
    headers: { Location: destination },
  });
  res.cookies.set(SSO_COOKIE, sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  // Non-auth presence marker for Next.js middleware (cannot match any >=16-char HUMAN_KEYS secret).
  res.cookies.set(COOKIE, "sso", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  res.cookies.set(SSO_STATE_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
  return res;
});
