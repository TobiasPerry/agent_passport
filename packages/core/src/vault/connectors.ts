import crypto from "node:crypto";
import type { ExecutionResult, Provider } from "@agent-passport/contracts";
import { actionDef } from "../catalog";
import { debitPagosBalance, getServiceToken, getVaultSecrets } from "../store";
import { RUN, type Api } from "./actions";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Server-side Access Keys Vault connectors (Real GitHub REST API + Pagos wallet).
// Raw keys are read ONLY from getVaultSecrets() — never exposed to agents.
// ============================================================================

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const FETCH_TIMEOUT_MS = 10_000;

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
  useLive: boolean
): Promise<ExecutionResult> {
  const title =
    typeof params.title === "string" && params.title.trim()
      ? params.title.trim()
      : "Agent Passport Automated Issue";
  const body =
    typeof params.body === "string"
      ? params.body
      : "Created via Agent Passport Authority Vault Proxy.";
  const labels = Array.isArray(params.labels)
    ? params.labels.filter((l): l is string => typeof l === "string")
    : undefined;

  if (!isValidGitHubRepo(repo)) {
    return {
      ok: false,
      summary: `Invalid GitHub repository resource '${repo}' (expected 'owner/repo')`,
    };
  }

  if (!useLive) {
    const mockIssueNumber = 100 + (Date.now() % 900);
    return {
      ok: true,
      summary: `[MOCK] Created GitHub issue #${mockIssueNumber} on ${repo}: "${title}"`,
      external_url: `https://github.com/${repo}/issues/${mockIssueNumber}`,
      data: {
        mode: "mock",
        repo,
        issue_number: mockIssueNumber,
        title,
        body,
        state: "open",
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
  useLive: boolean
): Promise<ExecutionResult> {
  if (!isValidGitHubRepo(repo)) {
    return {
      ok: false,
      summary: `Invalid GitHub repository resource '${repo}' (expected 'owner/repo')`,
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
  useLive: boolean
): Promise<ExecutionResult> {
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
  params: Record<string, unknown>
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
  const memo = typeof params.memo === "string" ? params.memo : undefined;

  return {
    ok: true,
    summary: `Pagos paid ${formatCents(amount)} to ${merchant} (Receipt ${receiptId} · Remaining balance: ${formatCents(debit.remaining_cents)})`,
    data: {
      receipt_id: receiptId,
      merchant,
      amount_cents: amount,
      remaining_cents: debit.remaining_cents,
      ...(memo ? { memo } : {}),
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
  params: Record<string, unknown>
): Promise<ExecutionResult> {
  const def = actionDef(action);
  const run = Object.hasOwn(RUN, action) ? RUN[action] : undefined;
  if (!def || !run) return { ok: false, summary: `Unsupported vault action '${action}'` };
  const service = action.split(":")[0];
  const target = service === "github" ? resource : resource.replace(`${service}:`, "");
  if (service === "github" && !isValidGitHubRepo(target)) {
    return { ok: false, summary: `Invalid GitHub repository resource '${resource}' (expected 'owner/repo')` };
  }
  const token = getServiceToken(service);
  if (!token) return { ok: true, summary: `[MOCK] ${def.does(resource)}`, data: { mode: "mock" } };
  try {
    return await run(signedIn(service, token), target, params);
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
}): Promise<ExecutionResult> {
  const secrets = getVaultSecrets();
  const useLiveGitHub = Boolean(secrets.github_token) && !secrets.mock_mode;

  if (input.provider === "github") {
    const repo = resolveGitHubRepo(input.resource, secrets.github_default_repo);

    switch (input.action) {
      case "github:create_issue":
        return executeGitHubCreateIssue(
          repo,
          input.params ?? {},
          secrets.github_token,
          useLiveGitHub
        );
      case "github:read_repo":
        return executeGitHubReadRepo(repo, secrets.github_token, useLiveGitHub);
      case "github:list_repos":
        return executeGitHubListRepos(
          secrets.github_default_repo,
          secrets.github_token,
          useLiveGitHub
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
        return executeCatalogAction(input.action, repo, input.params ?? {});
    }
  }

  if (input.provider === "pagos") {
    if (input.action === "pagos:pay") {
      return executePagosPay(
        input.resource,
        input.amount_cents,
        input.params ?? {}
      );
    }
    return {
      ok: false,
      summary: `Unsupported Pagos vault action '${input.action}'`,
    };
  }

  return executeCatalogAction(input.action, input.resource, input.params ?? {});
}
