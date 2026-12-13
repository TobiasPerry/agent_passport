import { NextResponse } from "next/server";
import { identifyHuman } from "@agent-passport/core/auth/identify";
import { getHuman } from "@agent-passport/core/store";
import { COOKIE, signedIn } from "@/lib/session";

// OWNED BY: DEV 2. The form at /login posts here. An empty key signs out.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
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
    },
  });
}

export async function POST(request: Request) {
  const key = String((await request.formData()).get("key") ?? "").trim();
  const person = identifyHuman(key);
  // 303 so the browser follows with a GET. Relative, so it works behind any host name.
  const res = new NextResponse(null, {
    status: 303,
    headers: { Location: person ? "/" : key ? "/login?wrong=1" : "/login" },
  });
  res.cookies.set(COOKIE, person ? key : "", {
    httpOnly: true,
    sameSite: "strict", // also what stops another site from approving on your behalf
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: person ? 12 * 3600 : 0,
  });
  return res;
}
