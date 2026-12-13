import { NextResponse, type NextRequest } from "next/server";

// Every page needs a signed-in person. Without the session cookie, go to /login and come back after.
// Whether the key in the cookie is still valid is checked by the page itself (via /api/session),
// since key lookup lives in the Node store, which middleware can't reach.
// API routes are left alone: they answer 401 themselves, and agents call them without a cookie.

const COOKIE = "passport_key"; // same name as COOKIE in lib/session.ts
const SSO_COOKIE = "ap_sso"; // same name as SSO_COOKIE in lib/session.ts

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Public product landing page at "/" stays accessible without signing in.
  if (pathname === "/") return NextResponse.next();

  if (request.cookies.get(COOKIE)?.value || request.cookies.get(SSO_COOKIE)?.value) {
    return NextResponse.next();
  }

  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Everything except /login, API and OAuth metadata routes, Next internals, and files with an extension.
  matcher: ["/((?!login|api/|\\.well-known/|_next/|.*\\.[^/]+$).*)"],
};
