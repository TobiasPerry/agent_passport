import { redirect } from "next/navigation";

// Mission Control lives at its own routes now; keep /app working for old links.
export default function AppConsolePage() {
  redirect("/passports");
}
