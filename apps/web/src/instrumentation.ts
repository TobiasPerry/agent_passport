// Runs once when the server starts, before any request: load the authority's saved state.
export async function register() {
  // Written as a positive check so the edge build drops this import entirely.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { openAuthority } = await import("./lib/authority");
    await openAuthority();
  }
}
