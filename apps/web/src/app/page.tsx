import { cookies } from "next/headers";
import { LandingPage } from "@/components/landing/LandingPage";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cookieStore = await cookies();
  const hasSessionCookie = Boolean(
    cookieStore.get("passport_key")?.value || cookieStore.get("ap_sso")?.value
  );

  return <LandingPage initialSignedIn={hasSessionCookie} />;
}
