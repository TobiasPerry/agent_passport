import { NextResponse } from "next/server";
import { syncUpstreamMcpTools } from "@agent-passport/core/vault/mcp-upstream";
import { finishUpstreamOAuth } from "@agent-passport/core/vault/upstream-oauth";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The MCP server sends the person's browser here after they approve. The `state` ties the
// answer to a sign-in this vault started; the tokens it earns never leave the server.
export const GET = withAuthority(async function GET(request: Request) {
  const url = new URL(request.url);
  const back = (outcome: string, detail: string) => {
    const to = new URL("/vault", url.origin);
    to.searchParams.set("vault", outcome);
    to.searchParams.set("detail", detail);
    return NextResponse.redirect(to);
  };

  const person = requireHuman(request, "vault:manage");
  if (person instanceof NextResponse) return back("error", "Sign in to Mission Control first, then connect the system again.");

  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state || !code) {
    return back("error", url.searchParams.get("error_description") ?? url.searchParams.get("error") ?? "The sign-in was cancelled.");
  }

  try {
    const id = await finishUpstreamOAuth(state, code);
    logChange(person, "vault:oauth_sign_in", id, `Signed in to '${id}' for the vault`);
    // Signed in but unreadable is still signed in: the tools can be refreshed from the vault.
    const tools = await syncUpstreamMcpTools(id).then((s) => s.discovered_tools.length, () => null);
    return back("connected", tools === null ? `Signed in to ${id}. Its tools could not be read yet.` : `Signed in to ${id}. ${tools} tool${tools === 1 ? "" : "s"} found.`);
  } catch (err) {
    return back("error", err instanceof Error ? err.message : "The sign-in failed.");
  }
});
