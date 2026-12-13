/** Where an MCP server sends the person back after they sign in for the vault. */
export const oauthCallbackUrl = (request: Request) =>
  `${new URL(request.url).origin}/api/vault/upstreams/oauth/callback`;
