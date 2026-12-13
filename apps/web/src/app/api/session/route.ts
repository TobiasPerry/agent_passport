import { NextResponse } from "next/server";
import { identifyHuman } from "@agent-passport/core/auth/identify";
import { getHuman } from "@agent-passport/core/store";
import { COOKIE, SSO_COOKIE, loginRequired, signedIn } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

// OWNED BY: DEV 2. The form at /login posts here. An empty key signs out.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuthority(async function GET(request: Request) {
  const person = signedIn(request);
  if (!person) {
    return NextResponse.json({ signed_in: false, principal: null });
  }
  const profile = getHuman(person.principal_id);
  return NextResponse.json({
    signed_in: true,
    principal: {
      principal_id: person.principal_id,
      display_name: profile?.display_name ?? person.principal_id,
      role_ids: profile?.role_ids ?? person.role_ids ?? [],
      can_switch: loginRequired(),
    },
  });
});

export const POST = withAuthority(async function POST(request: Request) {
  const form = await request.formData();
  const key = String(form.get("key") ?? "").trim();
  const person = identifyHuman(key);
  const next = safeNext(form.get("next"));
  // 303 so the browser follows with a GET. Relative, so it works behind any host name.
  const res = new NextResponse(null, {
    status: 303,
    headers: { Location: person ? next : loginUrl(next, Boolean(key)) },
  });
  res.cookies.set(COOKIE, person ? key : "", {
    httpOnly: true,
    sameSite: "strict", // also what stops another site from approving on your behalf
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: person ? 12 * 3600 : 0,
  });
  if (!person) {
    res.cookies.set(SSO_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
  }
  return res;
});

/** Only a path on this site, so the login form can't be used to send someone elsewhere. */
function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") && !next.startsWith("/login") ? next : "/passports";
}

function loginUrl(next: string, wrong: boolean): string {
  const params = new URLSearchParams();
  if (wrong) params.set("wrong", "1");
  if (next !== "/passports") params.set("next", next);
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}
