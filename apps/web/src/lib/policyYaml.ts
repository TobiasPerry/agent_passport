import type {
  AgentProfile,
  CapabilityScope,
  Provider,
  SystemStateSnapshot,
} from "@agent-passport/contracts";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Pure client-side serializer & parser for deterministic agent policy.yml files.
// Zero @agent-passport/core imports; uses only frozen @agent-passport/contracts types.

export const KNOWN_PROVIDERS: Provider[] = ["github", "pagos"];

export const KNOWN_ACTIONS: { id: string; provider: Provider; label: string }[] = [
  { id: "github:read_repo", provider: "github", label: "Read repository" },
  { id: "github:list_repos", provider: "github", label: "List repositories" },
  { id: "github:create_issue", provider: "github", label: "Create issue" },
  { id: "github:delete_repo", provider: "github", label: "Delete repository" },
  { id: "pagos:pay", provider: "pagos", label: "Execute payment" },
];

function yamlString(value: string): string {
  if (/^[a-zA-Z0-9._/:*-]+$/.test(value) && value !== "*") {
    return value;
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

/**
 * Serialize one agent's deterministic ceiling rules into a clean policy.yml document.
 */
export function agentPolicyToYaml(
  agent: AgentProfile,
  rootPrincipal = "tobias"
): string {
  const { ceiling_scope: s } = agent;
  const lines: string[] = [
    "# Agent Passport Authority · Deterministic Ceiling Policy",
    `# Principal: ${rootPrincipal} | Enforced at Layer 1 (<1ms, 0 LLM cost)`,
    "version: 1",
    `agent_id: ${yamlString(agent.agent_id)}`,
    `display_name: ${yamlString(agent.display_name)}`,
    "deterministic_ceiling:",
    "  providers:",
    ...(s.providers.length > 0
      ? s.providers.map((p) => `    - ${p}`)
      : ["    []"]),
    "  actions:",
    ...(s.actions.length > 0
      ? s.actions.map((a) => `    - ${yamlString(a)}`)
      : ["    []"]),
    "  allowed_resources:",
    ...(s.allowed_resources.length > 0
      ? s.allowed_resources.map((r) => `    - ${yamlString(r)}`)
      : ["    []"]),
    `  max_spend_usd: ${centsToDollars(s.max_spend_cents)}`,
  ];

  if (s.human_approval_above_cents !== undefined) {
    lines.push(
      `  human_approval_above_usd: ${centsToDollars(s.human_approval_above_cents)}`
    );
  } else {
    lines.push("  human_approval_above_usd: null");
  }

  lines.push(
    "chief_enforcement:",
    "  monotone_safety: true",
    "  layer1_deterministic: strict_subset_and_ed25519",
    "  layer2_semantic_chief: intent_and_injection_guard",
    "  auto_quarantine_on_injection: true"
  );

  return lines.join("\n") + "\n";
}

/**
 * Serialize the entire Authority state's deterministic policy into one downloadable policy.yml.
 */
export function fullAuthorityPolicyToYaml(state: SystemStateSnapshot): string {
  const topAgents = state.agents.filter((a) => !a.is_sub_agent);
  const lines: string[] = [
    "# Agent Passport Authority · policy.yml",
    "# Central deterministic ceilings + monotone Chief enforcement posture",
    "version: 1",
    "authority:",
    `  principal: ${yamlString(state.root_principal)}`,
    `  root_pubkey: ${yamlString(state.root_pubkey)}`,
    "  vault:",
    `    github_default_repo: ${yamlString(state.vault.github_default_repo)}`,
    `    mock_mode: ${state.vault.mock_mode ? "true" : "false"}`,
    "    secrets_policy: server_only_never_exposed",
    "chief:",
    "  monotone_safety: true",
    "  layer1_deterministic: ed25519_chain_scope_ttl_spend",
    "  layer2_semantic_llm: mandate_intent_and_prompt_injection",
    "  auto_quarantine_subtree: true",
    "agents:",
  ];

  for (const agent of topAgents) {
    const s = agent.ceiling_scope;
    lines.push(`  ${agent.agent_id}:`);
    lines.push(`    display_name: ${yamlString(agent.display_name)}`);
    lines.push(`    pubkey: ${yamlString(agent.pubkey)}`);
    lines.push("    deterministic_ceiling:");
    lines.push("      providers:");
    if (s.providers.length === 0) {
      lines.push("        []");
    } else {
      for (const p of s.providers) lines.push(`        - ${p}`);
    }
    lines.push("      actions:");
    if (s.actions.length === 0) {
      lines.push("        []");
    } else {
      for (const a of s.actions) lines.push(`        - ${yamlString(a)}`);
    }
    lines.push("      allowed_resources:");
    if (s.allowed_resources.length === 0) {
      lines.push("        []");
    } else {
      for (const r of s.allowed_resources) lines.push(`        - ${yamlString(r)}`);
    }
    lines.push(`      max_spend_usd: ${centsToDollars(s.max_spend_cents)}`);
    lines.push(
      `      human_approval_above_usd: ${
        s.human_approval_above_cents !== undefined
          ? centsToDollars(s.human_approval_above_cents)
          : "null"
      }`
    );
  }

  return lines.join("\n") + "\n";
}

function unquote(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
  return trimmed;
}

function parseInlineList(raw: string): string[] {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner
    .split(",")
    .map((item) => unquote(item))
    .filter(Boolean);
}

/**
 * Parse an edited single-agent policy.yml back into a validated CapabilityScope.
 * Supports both dollar fields (max_spend_usd / human_approval_above_usd) and cents equivalents.
 */
export function parseAgentPolicyYaml(yaml: string):
  | { ok: true; scope: CapabilityScope }
  | { ok: false; error: string } {
  const providers: string[] = [];
  const actions: string[] = [];
  const allowedResources: string[] = [];
  let maxSpendCents: number | undefined;
  let humanApprovalAboveCents: number | undefined;

  type ListSection = "providers" | "actions" | "allowed_resources" | null;
  let activeList: ListSection = null;
  let inCeiling = false;

  const rawLines = yaml.split(/\r?\n/);

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const rawLine = rawLines[i];
    const withoutComment = rawLine.replace(/\s+#.*$/, "");
    if (!withoutComment.trim() || withoutComment.trim().startsWith("#")) {
      continue;
    }

    const indent = withoutComment.length - withoutComment.trimStart().length;
    const trimmed = withoutComment.trim();

    if (indent === 0) {
      activeList = null;
      if (trimmed === "deterministic_ceiling:" || trimmed === "ceiling_scope:") {
        inCeiling = true;
        continue;
      }
      if (trimmed.endsWith(":")) {
        inCeiling = false;
        continue;
      }
      // Top-level scalar like version:, agent_id:, display_name:
      inCeiling = false;
      continue;
    }

    if (!inCeiling) continue;

    if (trimmed.startsWith("- ")) {
      if (!activeList) {
        return {
          ok: false,
          error: `Line ${lineNo}: unexpected list item "${trimmed}" outside a list field.`,
        };
      }
      const val = unquote(trimmed.slice(2));
      if (activeList === "providers") providers.push(val);
      if (activeList === "actions") actions.push(val);
      if (activeList === "allowed_resources") allowedResources.push(val);
      continue;
    }

    if (trimmed === "[]") {
      activeList = null;
      continue;
    }

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) {
      return {
        ok: false,
        error: `Line ${lineNo}: expected "key: value" syntax.`,
      };
    }

    const key = trimmed.slice(0, colonIdx).trim();
    const rest = trimmed.slice(colonIdx + 1).trim();
    activeList = null;

    if (key === "providers" || key === "actions" || key === "allowed_resources") {
      if (!rest) {
        activeList = key;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        const items = parseInlineList(rest);
        if (key === "providers") providers.push(...items);
        if (key === "actions") actions.push(...items);
        if (key === "allowed_resources") allowedResources.push(...items);
      } else {
        return {
          ok: false,
          error: `Line ${lineNo}: "${key}" must be a YAML list.`,
        };
      }
      continue;
    }

    if (key === "max_spend_usd") {
      const parsed = Number(rest);
      if (!Number.isFinite(parsed) || parsed < 0) {
        return {
          ok: false,
          error: `Line ${lineNo}: max_spend_usd must be a non-negative number.`,
        };
      }
      maxSpendCents = Math.round(parsed * 100);
      continue;
    }

    if (key === "max_spend_cents") {
      const parsed = Number(rest);
      if (!Number.isInteger(parsed) || parsed < 0) {
        return {
          ok: false,
          error: `Line ${lineNo}: max_spend_cents must be a non-negative integer.`,
        };
      }
      maxSpendCents = parsed;
      continue;
    }

    if (key === "human_approval_above_usd") {
      if (rest === "null" || rest === "~" || rest === "") {
        humanApprovalAboveCents = undefined;
      } else {
        const parsed = Number(rest);
        if (!Number.isFinite(parsed) || parsed < 0) {
          return {
            ok: false,
            error: `Line ${lineNo}: human_approval_above_usd must be a non-negative number or null.`,
          };
        }
        humanApprovalAboveCents = Math.round(parsed * 100);
      }
      continue;
    }

    if (key === "human_approval_above_cents") {
      if (rest === "null" || rest === "~" || rest === "") {
        humanApprovalAboveCents = undefined;
      } else {
        const parsed = Number(rest);
        if (!Number.isInteger(parsed) || parsed < 0) {
          return {
            ok: false,
            error: `Line ${lineNo}: human_approval_above_cents must be a non-negative integer or null.`,
          };
        }
        humanApprovalAboveCents = parsed;
      }
      continue;
    }
  }

  const invalidProviders = providers.filter(
    (p): p is string => !KNOWN_PROVIDERS.includes(p as Provider)
  );
  if (invalidProviders.length > 0) {
    return {
      ok: false,
      error: `Unsupported provider(s): ${invalidProviders.join(", ")}. Allowed: github, pagos.`,
    };
  }

  if (maxSpendCents === undefined) {
    return {
      ok: false,
      error: "Missing max_spend_usd (or max_spend_cents) under deterministic_ceiling.",
    };
  }

  return {
    ok: true,
    scope: {
      providers: Array.from(new Set(providers)) as Provider[],
      actions: Array.from(new Set(actions)),
      allowed_resources: Array.from(new Set(allowedResources)),
      max_spend_cents: maxSpendCents,
      ...(humanApprovalAboveCents !== undefined
        ? { human_approval_above_cents: humanApprovalAboveCents }
        : {}),
    },
  };
}
