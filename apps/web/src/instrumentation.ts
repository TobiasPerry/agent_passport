// Runs once when the server starts, before any request: load the authority's saved state.
export async function register() {
  // Written as a positive check so the edge build drops this import entirely.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { openAuthority } = await import("./lib/authority");
    // A failure here must not break the server for good: every request retries (withAuthority).
    await openAuthority().catch((err) =>
      console.error("[agent-passport] could not load state at start-up, will retry:", err instanceof Error ? err.message : err)
    );
  }
}
