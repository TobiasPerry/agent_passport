// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Human-facing names, logos and taglines for the agents the Authority knows about.

export interface AgentMeta {
  agentId: string;
  name: string;
  tagline: string;
  logo: string | null; // path under /public, or null for a generic mark
}

const KNOWN: Record<string, Omit<AgentMeta, "agentId">> = {
  muse: { name: "Muse", tagline: "Dev & ops agent", logo: "/agents/muse.png" },
  grok: { name: "Grok Bot", tagline: "Research & procurement", logo: "/agents/grok.png" },
  duet: { name: "Claude Duet", tagline: "Read-only assistant", logo: "/agents/duet.png" },
  openclaw: { name: "OpenClaw", tagline: "Personal agent · via MCP", logo: "/agents/openclaw.png" },
  hermes: { name: "Hermes", tagline: "Personal agent · via MCP", logo: "/agents/hermes.png" },
};

export function getAgentMeta(agentId: string, displayName?: string): AgentMeta {
  const known = KNOWN[agentId];
  if (known) return { agentId, ...known };
  // Agents that signed in over MCP OAuth get a "cimd:<domain>-<hash>" id; recognise
  // the personal agents we offer on the Connect screen by their client name.
  if (agentId.startsWith("cimd:") && displayName) {
    const match = /hermes/i.test(displayName) ? "hermes" : /openclaw/i.test(displayName) ? "openclaw" : null;
    if (match) return { agentId, ...KNOWN[match], name: displayName.split("(")[0].trim() || KNOWN[match].name };
  }
  // Sub-agents and unknown agents: derive a readable name from the id.
  const name =
    displayName?.split("·")[0]?.trim() ||
    agentId.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return { agentId, name, tagline: "Helper agent", logo: null };
}

/** The agents offered on the Connect screen, in display order. */
export const CONNECTABLE_AGENT_IDS = ["openclaw", "hermes", "muse", "grok", "duet"] as const;

export type ConnectableAgentId = (typeof CONNECTABLE_AGENT_IDS)[number];

/**
 * Agents that connect as MCP clients: they add this instance's /api/mcp gateway
 * to their own config and sign in through the OAuth consent screen. They become
 * an agent here (cimd:… id) only after the person approves them.
 */
export interface McpClientGuide {
  configPath: string;
  /** Key of the Agent Passport entry inside the agent's MCP server list. */
  serverName: string;
  configLanguage: "json5" | "yaml";
  /** Config block to paste, for a given gateway URL. */
  config: (mcpUrl: string) => string;
  /** Command that starts the browser sign-in, if the agent needs one. */
  loginCommand?: string;
  /** How the sign-in starts, in plain words. */
  signInHint: string;
  /** Known OAuth client_id (CIMD URL) this agent presents, used to spot its check-in. */
  knownClientId?: string;
  docsUrl: string;
}

export const MCP_CLIENT_GUIDES: Partial<Record<ConnectableAgentId, McpClientGuide>> = {
  // Verified against github.com/openclaw/openclaw docs/gateway/config-extensions.md (MCP)
  // and docs/cli/mcp/registry.md. OpenClaw only uses CIMD when
  // oauth.clientMetadataUrl is set (src/agents/mcp-oauth-provider.ts); otherwise
  // it attempts DCR, which this authorization server does not offer.
  openclaw: {
    configPath: "~/.openclaw/openclaw.json",
    serverName: "agent-passport",
    configLanguage: "json5",
    config: (mcpUrl) => `{
  mcp: {
    servers: {
      "agent-passport": {
        url: "${mcpUrl}",
        transport: "streamable-http",
        auth: "oauth",
        // Required: HTTPS client metadata document (see step 2)
        oauth: { clientMetadataUrl: "https://<your-host>/openclaw-client.json" },
      },
    },
  },
}`,
    loginCommand: "openclaw mcp login agent-passport",
    signInHint:
      "Replace the clientMetadataUrl placeholder first: OpenClaw has no built-in one and this app doesn't offer dynamic registration. Then run the login command; OpenClaw opens this app's consent screen in your browser.",
    docsUrl: "https://github.com/openclaw/openclaw/blob/main/docs/gateway/config-extensions.md",
  },
  // Verified against github.com/NousResearch/hermes-agent
  // apps/docs/content/en/reference/mcp-config-reference.md (OAuth 2.1 authentication).
  hermes: {
    configPath: "~/.hermes/config.yaml",
    serverName: "agent_passport",
    configLanguage: "yaml",
    config: (mcpUrl) => `mcp_servers:
  agent_passport:
    url: "${mcpUrl}"
    auth: oauth`,
    signInHint: "Restart Hermes. On first connect it opens this app's consent screen in your browser.",
    knownClientId: "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json",
    docsUrl:
      "https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/reference/mcp-config-reference.md",
  },
};
