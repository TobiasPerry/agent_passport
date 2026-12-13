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
};

export function getAgentMeta(agentId: string, displayName?: string): AgentMeta {
  const known = KNOWN[agentId];
  if (known) return { agentId, ...known };
  // Sub-agents and unknown agents: derive a readable name from the id.
  const name =
    displayName?.split("·")[0]?.trim() ||
    agentId.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return { agentId, name, tagline: "Helper agent", logo: null };
}

/** The agents offered on the Connect screen, in display order. */
export const CONNECTABLE_AGENT_IDS = ["muse", "grok", "duet"] as const;
