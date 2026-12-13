import { randomBytes } from "node:crypto";
import type { ExecutionResult } from "@agent-passport/contracts";

// ============================================================================
// How the vault performs each action in ../catalog.ts on the real service. These functions
// never see a key: they get `api`, which is already signed in to the right service.
// `target` is the resource without its service prefix ("#ops", "ENG", "owner/repo").
// `params` already passed the action's schema in the catalog.
// ============================================================================

/** Calls the service and returns its JSON. Throws with the service's message on any error. */
export type Api = (path: string, init?: { method?: string; body?: unknown }) => Promise<any>;

const seg = (s: string) => s.split("/").map(encodeURIComponent).join("/");
const gql = async (api: Api, query: string, variables: object) =>
  (await api("/graphql", { method: "POST", body: { query, variables } })).data;
const ok = (summary: string, data: Record<string, unknown>, external_url?: string): ExecutionResult => ({
  ok: true,
  summary,
  ...(external_url ? { external_url } : {}),
  data,
});

// Default branch, its head commit and that commit's tree.
async function head(api: Api, repo: string) {
  const { default_branch: branch } = await api(`/repos/${seg(repo)}`);
  const ref = await api(`/repos/${seg(repo)}/git/ref/heads/${seg(branch)}`);
  const commit = await api(`/repos/${seg(repo)}/git/commits/${ref.object.sha}`);
  return { branch, commit: ref.object.sha as string, tree: commit.tree.sha as string };
}

// Slack methods other than chat.postMessage want an id; names are looked up.
async function channelId(api: Api, target: string) {
  if (!target.startsWith("#")) return target;
  let cursor = "";
  do {
    const r = await api(
      `/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=200&cursor=${encodeURIComponent(cursor)}`
    );
    const c = r.channels.find((c: any) => c.name === target.slice(1));
    if (c) return c.id as string;
    cursor = r.response_metadata?.next_cursor ?? "";
  } while (cursor);
  throw new Error(`Slack channel ${target} not found`);
}

const LINEAR_ISSUE = `query($id: String!) { issue(id: $id) { id } }`;

// Kill-switch rollback. `id` is what RUN returned as data.number.
export const UNDO: Record<string, (api: Api, target: string, id: string) => Promise<string>> = {
  "github:open_pr": async (api, repo, id) => {
    const pr = await api(`/repos/${seg(repo)}/pulls/${id}`);
    if (pr.merged) throw new Error(`Pull request #${id} on ${repo} was already merged`);
    await api(`/repos/${seg(repo)}/pulls/${id}`, { method: "PATCH", body: { state: "closed" } });
    return `Closed pull request #${id} on ${repo}`;
  },
};

export const RUN: Record<
  string,
  (api: Api, target: string, params: any) => Promise<ExecutionResult>
> = {
  "github:list_files": async (api, repo) => {
    const { tree } = await head(api, repo);
    const t = await api(`/repos/${seg(repo)}/git/trees/${tree}?recursive=1`);
    const files = t.tree.filter((e: any) => e.type === "blob").map((e: any) => e.path);
    return ok(`Listed ${files.length} files in ${repo}${t.truncated ? " (GitHub truncated the list)" : ""}`, {
      files,
      truncated: !!t.truncated,
    });
  },

  "github:read_file": async (api, repo, { path }) => {
    const f = await api(`/repos/${seg(repo)}/contents/${seg(path)}`);
    if (Array.isArray(f) || f.type !== "file") throw new Error(`${path} is not a file`);
    if (f.encoding !== "base64") throw new Error(`${path} is too big to read through the API`);
    return ok(`Read ${path} from ${repo}`, { path, content: Buffer.from(f.content, "base64").toString("utf8") }, f.html_url);
  },

  "github:list_issues": async (api, repo) => {
    const all = await api(`/repos/${seg(repo)}/issues?state=open&per_page=100`);
    const issues = all
      .filter((i: any) => !i.pull_request)
      .map((i: any) => ({ number: i.number, title: i.title, url: i.html_url }));
    return ok(`Listed ${issues.length} open issues in ${repo}`, { issues });
  },

  "github:comment_issue": async (api, repo, { number, body }) => {
    const c = await api(`/repos/${seg(repo)}/issues/${number}/comments`, { method: "POST", body: { body } });
    return ok(`Commented on issue #${number} in ${repo}`, { id: c.id }, c.html_url);
  },

  "github:open_pr": async (api, repo, { title, body, files }) => {
    const r = `/repos/${seg(repo)}`;
    const { branch: base, commit, tree } = await head(api, repo);
    const existing = await api(`${r}/git/trees/${tree}?recursive=1`);
    if (existing.truncated) throw new Error("Repository is too large to check its file modes");
    const modes = new Map<string, string>(existing.tree.map((e: any) => [e.path, e.mode]));
    for (const f of files as { path: string }[]) {
      const m = modes.get(f.path);
      if (m === "120000" || m === "160000" || m === "040000") throw new Error(`${f.path} is a symlink, submodule or folder`);
    }
    const newTree = await api(`${r}/git/trees`, {
      method: "POST",
      body: {
        base_tree: tree,
        tree: files.map((f: any) => ({
          path: f.path,
          mode: modes.get(f.path) ?? "100644",
          type: "blob",
          content: f.content,
        })),
      },
    });
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-|-$/g, "") || "change";
    const branch = `agent/${slug}-${randomBytes(4).toString("hex")}`;
    const c = await api(`${r}/git/commits`, { method: "POST", body: { message: title, tree: newTree.sha, parents: [commit] } });
    await api(`${r}/git/refs`, { method: "POST", body: { ref: `refs/heads/${branch}`, sha: c.sha } });
    try {
      const pr = await api(`${r}/pulls`, { method: "POST", body: { title, body, head: branch, base } });
      return ok(`Opened pull request #${pr.number} in ${repo} from ${branch}`, { number: pr.number, branch }, pr.html_url);
    } catch (e) {
      await api(`${r}/git/refs/heads/${seg(branch)}`, { method: "DELETE" }).catch(() => {});
      throw e;
    }
  },

  "slack:read_channel": async (api, target) => {
    const id = await channelId(api, target);
    const h = await api(`/conversations.history?channel=${encodeURIComponent(id)}&limit=20`);
    const messages = h.messages.map((m: any) => ({ user: m.user, text: m.text, ts: m.ts }));
    return ok(`Read ${messages.length} messages from ${target}`, { messages });
  },

  "slack:post_message": async (api, target, { text }) => {
    const r = await api("/chat.postMessage", { method: "POST", body: { channel: target, text } });
    return ok(`Posted a message to ${target}`, { channel: r.channel, ts: r.ts });
  },

  "linear:list_tickets": async (api, key) => {
    const d = await gql(
      api,
      `query($key: String!) { issues(first: 50, filter: { team: { key: { eq: $key } }, state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title url state { name } } } }`,
      { key }
    );
    const tickets = d.issues.nodes.map((t: any) => ({ id: t.identifier, title: t.title, state: t.state.name, url: t.url }));
    return ok(`Listed ${tickets.length} open tickets in ${key}`, { tickets });
  },

  "linear:create_ticket": async (api, key, { title, description }) => {
    const team = (await gql(api, `query($key: String!) { teams(filter: { key: { eq: $key } }) { nodes { id } } }`, { key })).teams.nodes[0];
    if (!team) throw new Error(`Linear team ${key} not found`);
    const { issueCreate: r } = await gql(
      api,
      `mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }`,
      { input: { teamId: team.id, title, description } }
    );
    if (!r.success) throw new Error("Linear did not create the ticket");
    return ok(`Created ticket ${r.issue.identifier} in ${key}`, { id: r.issue.identifier }, r.issue.url);
  },

  "linear:comment_ticket": async (api, _key, { ticket, body }) => {
    const { issue } = await gql(api, LINEAR_ISSUE, { id: ticket });
    if (!issue) throw new Error(`Linear ticket ${ticket} not found`);
    const { commentCreate: r } = await gql(
      api,
      `mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success comment { url } } }`,
      { input: { issueId: issue.id, body } }
    );
    if (!r.success) throw new Error("Linear did not create the comment");
    return ok(`Commented on ${ticket}`, {}, r.comment?.url);
  },

  "vercel:list_deploys": async (api, project) => {
    const r = await api(`/v7/deployments?projectId=${encodeURIComponent(project)}&limit=10`);
    const deployments = r.deployments.map((d: any) => ({
      id: d.uid,
      url: d.url,
      state: d.readyState,
      target: d.target,
      created: d.created,
    }));
    return ok(`Listed ${deployments.length} deployments of ${project}`, { deployments });
  },

  "vercel:redeploy": async (api, project, { deployment }) => {
    const d = await api(`/v13/deployments/${encodeURIComponent(deployment)}`);
    if (d.name !== project) throw new Error(`Deployment ${deployment} does not belong to ${project}`);
    const n = await api("/v13/deployments?forceNew=1", {
      method: "POST",
      body: { name: d.name, deploymentId: d.id, target: d.target ?? d.customEnvironment?.id ?? undefined },
    });
    return ok(`Redeployed ${deployment} of ${project} as ${n.id}`, { id: n.id, state: n.readyState, target: n.target }, n.url ? `https://${n.url}` : undefined);
  },
};
