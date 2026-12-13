import { NextResponse, type NextRequest } from "next/server";

// When sign-in is on, every page needs a signed-in person. Without the session cookie, go to /login and come back after.
// Whether the key in the cookie is still valid is checked by the page itself (via /api/session),
// since key lookup lives in the Node store, which middleware can't reach.
// API routes are left alone: they answer 401 themselves, and agents call them without a cookie.

const COOKIE = "passport_key"; // same name as COOKIE in lib/session.ts
const SSO_COOKIE = "ap_sso"; // same name as SSO_COOKIE in lib/session.ts

// Same rule as loginRequired in lib/session.ts: no sign-in on your own machine unless HUMAN_KEYS is set.
const LOGIN_REQUIRED = Boolean(process.env.HUMAN_KEYS?.trim()) || process.env.NODE_ENV === "production";

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Public product landing page at "/" stays accessible without signing in.
  if (pathname === "/") return NextResponse.next();

  if (
    !LOGIN_REQUIRED ||
    request.cookies.get(COOKIE)?.value ||
    request.cookies.get(SSO_COOKIE)?.value
  ) {
    return NextResponse.next();
  }

  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except /login, /docs, API and OAuth metadata routes, Next internals, and files with an extension.
  matcher: ["/((?!login|docs(?:/|$)|api/|\\.well-known/|_next/|.*\\.[^/]+$).*)"],
};
