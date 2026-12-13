import crypto from "node:crypto";
import type {
  ExecutionResult,
  Provider,
  RollbackResult,
} from "@agent-passport/contracts";
import { actionDef } from "../catalog";
import {
  creditPagosBalance,
  debitPagosBalance,
  getActionJournalForPassports,
  getServiceToken,
  getVaultSecrets,
  listAllUpstreamSecrets,
  markJournalEntryRolledBack,
  recordActionJournal,
} from "../store";
import { RUN, UNDO, type Api } from "./actions";
import { scanOutboundParams } from "./dlp";
import { executeUpstreamMcpTool } from "./mcp-upstream";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Server-side Access Keys Vault connectors (Real GitHub REST API + Pagos wallet).
// Raw keys are read ONLY from getVaultSecrets() — never exposed to agents.
// Enforces outbound DLP scanning, dry-run gating, cryptographic provenance
// footers, action journaling, and Kill-Switch rollback compensation.
// ============================================================================

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const FETCH_TIMEOUT_MS = 10_000;

export interface VaultProvenance {
  passport_id: string;
  agent_id: string;
  chain?: string[];
  root_principal?: string;
}

function formatCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function isValidGitHubRepo(repo: string): boolean {
  if (!GITHUB_REPO_PATTERN.test(repo)) return false;
  const [owner, name] = repo.split("/");
  if (!owner || !name) return false;
  if (owner === "." || owner === ".." || name === "." || name === "..") {
    return false;
  }
  return true;
}

function resolveGitHubRepo(resource: string, defaultRepo: string): string {
  const trimmed = resource.trim();
  if (!trimmed || trimmed === "*") {
    return defaultRepo;
  }
  return trimmed;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "agent-passport-authority",
    "Content-Type": "application/json",
  };
}

function formatProvenanceFooter(provenance?: VaultProvenance): string {
  if (!provenance) return "";
  const principal = provenance.root_principal ?? "tobias";
  const chainStr =
    provenance.chain && provenance.chain.length > 0
      ? provenance.chain.join(" -> ")
      : provenance.passport_id;
  return `\n\n---\n_Authorized via Agent Passport Authority · Principal: \`root:${principal}\` · Agent: \`${provenance.agent_id}\` · Chain: \`${chainStr}\`_`;
}

async function parseGitHubError(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { message?: unknown };
    if (typeof json.message === "string" && json.message.trim()) {
      return json.message.trim();
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  return res.statusText || `HTTP ${res.status}`;
}

async function executeGitHubCreateIssue(
  repo: string,
  params: Record<string, unknown>,
  token: string,
  useLive: boolean,
  dryRun: boolean,
  provenance?: VaultProvenance
): Promise<ExecutionResult> {
  const title =
    typeof params.title === "string" && params.title.trim()
      ? params.title.trim()
      : "Agent Passport Automated Issue";
  const rawBody =
    typeof params.body === "string"
      ? params.body
      : "Created via Agent Passport Authority Vault Proxy.";
  const body = `${rawBody}${formatProvenanceFooter(provenance)}`;
  const labels = Array.isArray(params.labels)
    ? params.labels.filter((l): l is string => typeof l === "string")
    : undefined;

  if (!isValidGitHubRepo(repo)) {
    return {
      ok: false,
      summary: `Invalid GitHub repository resource '${repo}' (expected 'owner/repo')`,
    };
  }

  if (dryRun) {
    return {
      ok: true,
      summary: `[DRY-RUN] Would create GitHub issue on ${repo}: "${title}"`,
      data: {
        mode: "dry_run",
        repo,
        title,
        body,
        ...(labels && labels.length > 0 ? { labels } : {}),
        ...(provenance ? { provenance } : {}),
      },
    };
  }

  if (!useLive) {
    const mockIssueNumber = 100 + (Date.now() % 900);
    const externalUrl = `https://github.com/${repo}/issues/${mockIssueNumber}`;

    if (provenance) {
      recordActionJournal({
        timestamp: Date.now(),
        passport_id: provenance.passport_id,
        agent_id: provenance.agent_id,
        provider: "github",
        action: "github:create_issue",
        resource: repo,
        external_id: String(mockIssueNumber),
        external_url: externalUrl,
        mode: "mock",
      });
    }

    return {
      ok: true,
      summary: `[MOCK] Created GitHub issue #${mockIssueNumber} on ${repo}: "${title}"`,
      external_url: externalUrl,
      data: {
        mode: "mock",
        repo,
        issue_number: mockIssueNumber,
        title,
        body,
        state: "open",
        ...(provenance ? { provenance } : {}),
      },
    };
  }

  try {
    const payload: Record<string, unknown> = { title, body };
    if (labels && labels.length > 0) {
      payload.labels = labels;
    }

    const res = await fetch(`${GITHUB_API_BASE}/repos/${repo}/issues`, {
      method: "POST",
      headers: githubHeaders(token),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errMsg = await parseGitHubError(res);
      return {
        ok: false,
        summary: `GitHub API error (${res.status}) creating issue on ${repo}: ${errMsg}`,
        data: { mode: "live", repo, status: res.status },
      };
    }

    const issue = (await res.json()) as {
      number?: number;
      html_url?: string;
      title?: string;
      state?: string;
    };

    const issueNum = issue.number ?? 0;
    const issueTitle = issue.title ?? title;

    if (provenance && issueNum > 0) {
      recordActionJournal({
        timestamp: Date.now(),
        passport_id: provenance.passport_id,
        agent_id: provenance.agent_id,
        provider: "github",
        action: "github:create_issue",
        resource: repo,
        external_id: String(issueNum),
        external_url: issue.html_url,
        mode: "live",
      });
    }

    return {
      ok: true,
      summary: `Created GitHub issue #${issueNum} on ${repo}: "${issueTitle}"`,
      external_url: issue.html_url,
      data: {
        mode: "live",
        repo,
        issue_number: issueNum,
        title: issueTitle,
        state: issue.state ?? "open",
        ...(provenance ? { provenance } : {}),
      },
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected network error";
    return {
      ok: false,
      summary: `GitHub request failed for ${repo}: ${message}`,
      data: { mode: "live", repo },
    };
  }
}

async function executeGitHubReadRepo(
  repo: string,
  token: string,
  useLive: boolean,
  dryRun: boolean
): Promise<ExecutionResult> {
  if (!isValidGitHubRepo(repo)) {
    return {
      ok: false,
      summary: `Invalid GitHub repository resource '${repo}' (expected 'owner/repo')`,
    };
  }

  if (dryRun) {
    return {
      ok: true,
      summary: `[DRY-RUN] Would read GitHub repository ${repo}`,
      external_url: `https://github.com/${repo}`,
      data: { mode: "dry_run", full_name: repo },
    };
  }

  if (!useLive) {
    return {
      ok: true,
      summary: `[MOCK] Read GitHub repository ${repo} (default branch: main, open issues: 3)`,
      external_url: `https://github.com/${repo}`,
      data: {
        mode: "mock",
        full_name: repo,
        default_branch: "main",
        private: false,
        stargazers_count: 42,
        open_issues_count: 3,
      },
    };
  }

  try {
    const res = await fetch(`${GITHUB_API_BASE}/repos/${repo}`, {
      method: "GET",
      headers: githubHeaders(token),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (!res.ok) {
      const errMsg = await parseGitHubError(res);
      return {
        ok: false,
        summary: `GitHub API error (${res.status}) reading repo ${repo}: ${errMsg}`,
        data: { mode: "live", repo, status: res.status },
      };
    }

    const data = (await res.json()) as {
      full_name?: string;
      description?: string | null;
      html_url?: string;
      default_branch?: string;
      private?: boolean;
      stargazers_count?: number;
      open_issues_count?: number;
    };

    const fullName = data.full_name ?? repo;
    const branch = data.default_branch ?? "main";
    const stars = data.stargazers_count ?? 0;

    return {
      ok: true,
      summary: `Read GitHub repository ${fullName} (branch: ${branch}, ★ ${stars}, open issues: ${data.open_issues_count ?? 0})`,
      external_url: data.html_url ?? `https://github.com/${fullName}`,
      data: {
        mode: "live",
        full_name: fullName,
        description: data.description ?? null,
        default_branch: branch,
        private: Boolean(data.private),
        stargazers_count: stars,
        open_issues_count: data.open_issues_count ?? 0,
      },
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected network error";
    return {
      ok: false,
      summary: `GitHub request failed reading ${repo}: ${message}`,
      data: { mode: "live", repo },
    };
  }
}

async function executeGitHubListRepos(
  defaultRepo: string,
  token: string,
  useLive: boolean,
  dryRun: boolean
): Promise<ExecutionResult> {
  if (dryRun) {
    return {
      ok: true,
      summary: `[DRY-RUN] Would list GitHub repositories`,
      data: { mode: "dry_run" },
    };
  }

  if (!useLive) {
    return {
      ok: true,
      summary: `[MOCK] Listed 1 GitHub repository (${defaultRepo})`,
      external_url: `https://github.com/${defaultRepo}`,
      data: {
        mode: "mock",
        count: 1,
        repos: [
          {
            full_name: defaultRepo,
            private: false,
            default_branch: "main",
            html_url: `https://github.com/${defaultRepo}`,
          },
        ],
      },
    };
  }

  try {
    const res = await fetch(
      `${GITHUB_API_BASE}/user/repos?per_page=10&sort=updated`,
      {
        method: "GET",
        headers: githubHeaders(token),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }
    );

    if (!res.ok) {
      const errMsg = await parseGitHubError(res);
      return {
        ok: false,
        summary: `GitHub API error (${res.status}) listing repos: ${errMsg}`,
        data: { mode: "live", status: res.status },
      };
    }

    const rawRepos = (await res.json()) as Array<{
      full_name?: string;
      private?: boolean;
      default_branch?: string;
      html_url?: string;
    }>;

    const repos = rawRepos.map((r) => ({
      full_name: r.full_name ?? "unknown",
      private: Boolean(r.private),
      default_branch: r.default_branch ?? "main",
      html_url: r.html_url ?? "",
    }));

    const preview = repos
      .slice(0, 3)
      .map((r) => r.full_name)
      .join(", ");

    return {
      ok: true,
      summary: `Listed ${repos.length} GitHub repositories${preview ? ` (${preview}${repos.length > 3 ? ", …" : ""})` : ""}`,
      external_url: "https://github.com?tab=repositories",
      data: {
        mode: "live",
        count: repos.length,
        repos,
      },
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Unexpected network error";
    return {
      ok: false,
      summary: `GitHub request failed listing repos: ${message}`,
      data: { mode: "live" },
    };
  }
}

function executePagosPay(
  merchant: string,
  amountCents: number | undefined,
  params: Record<string, unknown>,
  dryRun: boolean,
  provenance?: VaultProvenance
): ExecutionResult {
  const rawAmount =
    amountCents ??
    (typeof params.amount_cents === "number" ? params.amount_cents : 0);

  if (!Number.isFinite(rawAmount) || Math.floor(rawAmount) <= 0) {
    return {
      ok: false,
      summary: `Invalid Pagos payment amount: ${rawAmount} (must be > 0 cents)`,
    };
  }

  const amount = Math.floor(rawAmount);
  const memo = typeof params.memo === "string" ? params.memo : undefined;

  if (dryRun) {
    return {
      ok: true,
      summary: `[DRY-RUN] Would pay ${formatCents(amount)} to ${merchant} (wallet not debited)`,
      data: {
        mode: "dry_run",
        merchant,
        amount_cents: amount,
        ...(memo ? { memo } : {}),
        ...(provenance ? { provenance } : {}),
      },
    };
  }

  const debit = debitPagosBalance(amount);

  if (!debit.ok) {
    return {
      ok: false,
      summary: `Pagos payment declined: insufficient funds for ${formatCents(amount)} to ${merchant} (remaining balance: ${formatCents(debit.remaining_cents)})`,
      data: {
        merchant,
        amount_cents: amount,
        remaining_cents: debit.remaining_cents,
      },
    };
  }

  const receiptId = `rcpt_${crypto.randomBytes(4).toString("hex")}`;

  if (provenance) {
    recordActionJournal({
      timestamp: Date.now(),
      passport_id: provenance.passport_id,
      agent_id: provenance.agent_id,
      provider: "pagos",
      action: "pagos:pay",
      resource: merchant,
      amount_cents: amount,
      external_id: receiptId,
      mode: "mock",
    });
  }

  return {
    ok: true,
    summary: `Pagos paid ${formatCents(amount)} to ${merchant} (Receipt ${receiptId} · Remaining balance: ${formatCents(debit.remaining_cents)})`,
    data: {
      receipt_id: receiptId,
      merchant,
      amount_cents: amount,
      remaining_cents: debit.remaining_cents,
      ...(memo ? { memo } : {}),
      ...(provenance ? { provenance } : {}),
    },
  };
}

const BASE: Record<string, string> = {
  github: GITHUB_API_BASE,
  slack: "https://slack.com/api",
  linear: "https://api.linear.app",
  vercel: "https://api.vercel.com",
};

// Signed in to one service. The key stays in this closure.
function signedIn(service: string, token: string): Api {
  const headers =
    service === "github"
      ? githubHeaders(token)
      : {
          // Linear personal keys are sent without "Bearer".
          Authorization: service === "linear" ? token : `Bearer ${token}`,
          "Content-Type": "application/json; charset=utf-8",
        };
  return async (path, init) => {
    const res = await fetch(BASE[service] + path, {
      method: init?.method ?? "GET",
      headers,
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const json = await res.json().catch(() => ({}));
    // Slack and Linear report errors inside a 200.
    const inner = service === "slack" && json.ok === false ? json.error : json.errors?.[0]?.message;
    if (!res.ok || inner) {
      const why = inner ?? json.error?.message ?? json.message ?? res.statusText;
      throw new Error(`${service} error (${res.status}): ${why}`);
    }
    return json;
  };
}

async function executeCatalogAction(
  action: string,
  resource: string,
  params: Record<string, unknown>,
  dryRun: boolean,
  provenance?: VaultProvenance
): Promise<ExecutionResult> {
  const def = actionDef(action);
  const run = Object.hasOwn(RUN, action) ? RUN[action] : undefined;
  if (!def || !run) return { ok: false, summary: `Unsupported vault action '${action}'` };
  const service = action.split(":")[0];
  const target = service === "github" ? resource : resource.replace(`${service}:`, "");
  if (service === "github" && !isValidGitHubRepo(target)) {
    return { ok: false, summary: `Invalid GitHub repository resource '${resource}' (expected 'owner/repo')` };
  }
  if (dryRun) return { ok: true, summary: `[DRY-RUN] ${def.does(resource)}`, data: { mode: "dry_run" } };
  const token = getServiceToken(service);
  const journal = (mode: "mock" | "live", result: ExecutionResult) => {
    if (provenance && def.kind !== "read") {
      const id = result.data?.number ?? result.data?.id;
      recordActionJournal({
        timestamp: Date.now(),
        passport_id: provenance.passport_id,
        agent_id: provenance.agent_id,
        provider: service,
        action,
        resource,
        external_id: id === undefined ? undefined : String(id),
        external_url: result.external_url,
        mode,
      });
    }
    return result;
  };
  if (!token) return journal("mock", { ok: true, summary: `[MOCK] ${def.does(resource)}`, data: { mode: "mock" } });
  try {
    return journal("live", await run(signedIn(service, token), target, params));
  } catch (e) {
    return { ok: false, summary: e instanceof Error ? e.message : String(e) };
  }
}

export async function executeVaultAction(input: {
  provider: Provider;
  action: string;
  resource: string;
  amount_cents?: number;
  params: Record<string, unknown>;
  dry_run?: boolean;
  provenance?: VaultProvenance;
}): Promise<ExecutionResult> {
  const secrets = getVaultSecrets();
  const useLiveGitHub = Boolean(secrets.github_token) && !secrets.mock_mode;
  const dryRun = input.dry_run === true;

  // Outbound DLP / secret exfiltration gate (runs BEFORE any external call or wallet debit)
  const dlp = scanOutboundParams(
    input.params ?? {},
    [
      secrets.github_token,
      ...Object.keys(BASE).map(getServiceToken),
      ...listAllUpstreamSecrets(),
    ]
  );
  if (!dlp.ok) {
    const categories = Array.from(
      new Set(dlp.findings.map((f) => f.category))
    ).join(", ");
    return {
      ok: false,
      summary: `Vault DLP blocked outbound '${input.action}': sensitive credential pattern detected (${categories})`,
      data: {
        blocked_by: "dlp",
        findings: dlp.findings,
      },
    };
  }

  if (input.provider === "github") {
    const repo = resolveGitHubRepo(input.resource, secrets.github_default_repo);

    switch (input.action) {
      case "github:create_issue":
        return executeGitHubCreateIssue(
          repo,
          input.params ?? {},
          secrets.github_token,
          useLiveGitHub,
          dryRun,
          input.provenance
        );
      case "github:read_repo":
        return executeGitHubReadRepo(
          repo,
          secrets.github_token,
          useLiveGitHub,
          dryRun
        );
      case "github:list_repos":
        return executeGitHubListRepos(
          secrets.github_default_repo,
          secrets.github_token,
          useLiveGitHub,
          dryRun
        );
      case "github:delete_repo":
        // Always safe-simulated — NEVER actually delete a repository!
        return {
          ok: true,
          summary: `[SAFE-SIMULATED] Simulated github:delete_repo on ${repo} (destructive deletion is permanently disabled in Vault)`,
          data: {
            mode: "safe_simulated",
            repo,
            deleted: false,
          },
        };
      default:
        return executeCatalogAction(input.action, repo, input.params ?? {}, dryRun, input.provenance);
    }
  }

  if (input.provider === "pagos") {
    if (input.action === "pagos:pay") {
      return executePagosPay(
        input.resource,
        input.amount_cents,
        input.params ?? {},
        dryRun,
        input.provenance
      );
    }
    return {
      ok: false,
      summary: `Unsupported Pagos vault action '${input.action}'`,
    };
  }

  if (input.provider === "mcp") {
    const parts = input.action.split(":");
    const upstreamId = parts.length >= 3 ? parts[1] : input.resource;
    const toolName = parts.length >= 3 ? parts.slice(2).join(":") : input.action;
    const res = await executeUpstreamMcpTool({
      upstreamId,
      toolName,
      args: input.params ?? {},
      dryRun,
    });
    if (res.ok && input.provenance && !dryRun) {
      recordActionJournal({
        timestamp: Date.now(),
        passport_id: input.provenance.passport_id,
        agent_id: input.provenance.agent_id,
        provider: "mcp",
        action: input.action,
        resource: upstreamId,
        mode: "live",
      });
    }
    return res;
  }

  return executeCatalogAction(input.action, input.resource, input.params ?? {}, dryRun, input.provenance);
}

/**
 * Kill-Switch Rollback: compensates reversible actions journaled under the
 * revoked/quarantined passport IDs (refunds simulated Pagos debits and closes
 * created GitHub issues).
 */
export async function rollbackPassportActions(
  passportIds: readonly string[]
): Promise<RollbackResult[]> {
  const entries = getActionJournalForPassports(passportIds).filter(
    (e) => !e.rolled_back
  );
  const secrets = getVaultSecrets();
  const useLiveGitHub = Boolean(secrets.github_token) && !secrets.mock_mode;
  const results: RollbackResult[] = [];

  for (const entry of entries) {
    if (entry.action === "pagos:pay" && entry.amount_cents && entry.amount_cents > 0) {
      const credit = creditPagosBalance(entry.amount_cents);
      if (credit.ok) {
        markJournalEntryRolledBack(entry.entry_id);
        results.push({
          entry_id: entry.entry_id,
          action: entry.action,
          ok: true,
          summary: `Refunded ${formatCents(entry.amount_cents)} from ${entry.resource} (Receipt ${entry.external_id ?? "n/a"} · Balance: ${formatCents(credit.remaining_cents)})`,
        });
      } else {
        results.push({
          entry_id: entry.entry_id,
          action: entry.action,
          ok: false,
          summary: `Failed to refund ${formatCents(entry.amount_cents)} for ${entry.entry_id}`,
        });
      }
      continue;
    }

    if (entry.action === "github:create_issue" && entry.external_id) {
      const issueNumber = Number(entry.external_id);
      if (
        entry.mode === "live" &&
        useLiveGitHub &&
        isValidGitHubRepo(entry.resource) &&
        Number.isInteger(issueNumber) &&
        issueNumber > 0
      ) {
        try {
          const res = await fetch(
            `${GITHUB_API_BASE}/repos/${entry.resource}/issues/${issueNumber}`,
            {
              method: "PATCH",
              headers: githubHeaders(secrets.github_token),
              body: JSON.stringify({ state: "closed" }),
              signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            }
          );
          if (res.ok) {
            markJournalEntryRolledBack(entry.entry_id);
            results.push({
              entry_id: entry.entry_id,
              action: entry.action,
              ok: true,
              summary: `Closed GitHub issue #${issueNumber} on ${entry.resource}`,
            });
          } else {
            const errMsg = await parseGitHubError(res);
            results.push({
              entry_id: entry.entry_id,
              action: entry.action,
              ok: false,
              summary: `Failed to close GitHub issue #${issueNumber} on ${entry.resource}: ${errMsg}`,
            });
          }
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Unexpected network error";
          results.push({
            entry_id: entry.entry_id,
            action: entry.action,
            ok: false,
            summary: `Failed to close GitHub issue #${issueNumber}: ${message}`,
          });
        }
      } else {
        markJournalEntryRolledBack(entry.entry_id);
        results.push({
          entry_id: entry.entry_id,
          action: entry.action,
          ok: true,
          summary: `[MOCK] Closed GitHub issue #${entry.external_id} on ${entry.resource}`,
        });
      }
      continue;
    }

    const what = actionDef(entry.action)?.does(entry.resource) ?? entry.action;
    let ok = false;
    let summary = `Can't be undone automatically: ${what}`;
    if (entry.mode === "mock") {
      ok = true;
      summary = `[MOCK] Undid: ${what}`;
    } else if (UNDO[entry.action] && entry.external_id) {
      try {
        const api = signedIn(entry.provider, getServiceToken(entry.provider));
        summary = await UNDO[entry.action](api, entry.resource, entry.external_id);
        ok = true;
      } catch (e) {
        summary = `Failed to undo: ${what}. ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    if (ok) markJournalEntryRolledBack(entry.entry_id);
    results.push({ entry_id: entry.entry_id, action: entry.action, ok, summary });
  }

  return results;
}
