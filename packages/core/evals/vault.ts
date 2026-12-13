import assert from "node:assert/strict";
import { CATALOG } from "../src/catalog.js";
import { RUN, type Api } from "../src/vault/actions.js";

// Fake api: records "METHOD path", answers from `routes` (first key the call starts with).
const fake = (routes: Record<string, any>) => {
  const calls: { call: string; body?: any }[] = [];
  const api: Api = async (path, init) => {
    const call = `${init?.method ?? "GET"} ${path}`;
    calls.push({ call, body: init?.body });
    const key = Object.keys(routes).find((k) => call.startsWith(k));
    if (!key) throw new Error(`unexpected ${call}`);
    const r = routes[key];
    if (r instanceof Error) throw r;
    return typeof r === "function" ? r(init?.body) : r;
  };
  return { api, calls, names: () => calls.map((c) => c.call) };
};

const gh = (extra: Record<string, any> = {}) => ({
  "GET /repos/o/r/git/trees/T0": { truncated: false, tree: [{ path: "run.sh", mode: "100755", type: "blob" }, { path: "a.txt", mode: "100644", type: "blob" }] },
  "GET /repos/o/r/git/ref/heads/main": { object: { sha: "C0" } },
  "GET /repos/o/r/git/commits/C0": { tree: { sha: "T0" } },
  "GET /repos/o/r": { default_branch: "main" },
  "POST /repos/o/r/git/trees": { sha: "T1" },
  "POST /repos/o/r/git/commits": { sha: "C1" },
  "POST /repos/o/r/git/refs": {},
  "POST /repos/o/r/pulls": { number: 7, html_url: "https://github.com/o/r/pull/7" },
  "DELETE /repos/o/r/git/refs/heads/": {},
  ...extra,
});
const files = [{ path: "run.sh", content: "x" }, { path: "new.txt", content: "y" }];

// open_pr: order, modes, branch name
{
  const f = fake(gh());
  const r = await RUN["github:open_pr"](f.api, "o/r", { title: "Fix it", body: "b", files });
  assert.deepEqual(f.names().map((n) => n.split("?")[0]), [
    "GET /repos/o/r", "GET /repos/o/r/git/ref/heads/main", "GET /repos/o/r/git/commits/C0",
    "GET /repos/o/r/git/trees/T0", "POST /repos/o/r/git/trees", "POST /repos/o/r/git/commits",
    "POST /repos/o/r/git/refs", "POST /repos/o/r/pulls",
  ]);
  const tree = f.calls[4].body;
  assert.equal(tree.base_tree, "T0");
  assert.deepEqual(tree.tree.map((t: any) => t.mode), ["100755", "100644"]);
  assert.deepEqual(f.calls[5].body.parents, ["C0"]);
  assert.match(f.calls[6].body.ref, /^refs\/heads\/agent\/fix-it-[0-9a-f]{8}$/);
  assert.equal(f.calls[7].body.base, "main");
  assert.equal(r.ok, true);
}

// hostile titles still give agent/ branches, and the default branch is never written
for (const title of ["main", "../../main", "///", "A".repeat(100)]) {
  const f = fake(gh());
  await RUN["github:open_pr"](f.api, "o/r", { title, body: "b", files });
  const ref = f.calls.find((c) => c.call === "POST /repos/o/r/git/refs")!.body.ref;
  assert.match(ref, /^refs\/heads\/agent\/[a-z0-9-]+-[0-9a-f]{8}$/);
  assert.ok(ref.length <= "refs/heads/agent/".length + 40 + 9);
  assert.ok(!f.names().some((n) => n.startsWith("PATCH") || n.startsWith("DELETE")));
}

// commit fails: no ref created
{
  const f = fake(gh({ "POST /repos/o/r/git/commits": new Error("boom") }));
  await assert.rejects(RUN["github:open_pr"](f.api, "o/r", { title: "t", body: "b", files }), /boom/);
  assert.ok(!f.names().includes("POST /repos/o/r/git/refs"));
}

// PR fails: branch deleted, original error rethrown
{
  const f = fake(gh({ "POST /repos/o/r/pulls": new Error("nope") }));
  await assert.rejects(RUN["github:open_pr"](f.api, "o/r", { title: "t", body: "b", files }), /nope/);
  const ref = f.calls.find((c) => c.call === "POST /repos/o/r/git/refs")!.body.ref.replace("refs/", "");
  assert.equal(f.names().at(-1), `DELETE /repos/o/r/git/refs/${ref}`);
}

// symlink refused before anything is written
{
  const f = fake(gh({ "GET /repos/o/r/git/trees/T0": { tree: [{ path: "run.sh", mode: "120000", type: "blob" }] } }));
  await assert.rejects(RUN["github:open_pr"](f.api, "o/r", { title: "t", body: "b", files }), /symlink/);
  assert.ok(!f.names().some((n) => n.startsWith("POST")));
}

// read_file: UTF-8 decoding, folders refused
{
  const content = Buffer.from("café ñ €").toString("base64");
  const r: any = await RUN["github:read_file"](fake({ "GET": { type: "file", encoding: "base64", content } }).api, "o/r", { path: "a b/é.txt" });
  assert.equal(r.data.content, "café ñ €");
  assert.ok(!r.summary.includes("café"));
  await assert.rejects(RUN["github:read_file"](fake({ GET: [] }).api, "o/r", { path: "src" }), /not a file/);
  await assert.rejects(RUN["github:read_file"](fake({ GET: { type: "file", encoding: "none", content: "" } }).api, "o/r", { path: "big" }), /too big/);
}

// list_issues drops pull requests
{
  const r: any = await RUN["github:list_issues"](
    fake({ GET: [{ number: 1, title: "a", html_url: "u" }, { number: 2, title: "pr", pull_request: {} }] }).api, "o/r", {});
  assert.deepEqual(r.data.issues.map((i: any) => i.number), [1]);
}

// redeploy: other project refused, same target kept
{
  const d = { id: "dpl_1", name: "other", target: "production" };
  const f = fake({ "GET /v13/deployments/dpl_1": d });
  await assert.rejects(RUN["vercel:redeploy"](f.api, "mine", { deployment: "dpl_1" }), /does not belong/);
  assert.ok(!f.names().some((n) => n.startsWith("POST")));
  const g = fake({ "GET /v13/deployments/dpl_1": { ...d, name: "mine" }, "POST /v13/deployments": { id: "dpl_2" } });
  await RUN["vercel:redeploy"](g.api, "mine", { deployment: "dpl_1" });
  assert.deepEqual(g.calls[1].body, { name: "mine", deploymentId: "dpl_1", target: "production" });
}

// every catalog action is implemented here or is one of the four that live elsewhere
const elsewhere = ["github:read_repo", "github:list_repos", "github:create_issue", "pagos:pay"];
for (const a of Object.keys(CATALOG)) assert.ok(a in RUN || elsewhere.includes(a), `${a} has no implementation`);

// files that usually hold keys need a person; ordinary ones don't
const human = (path: string) => CATALOG["github:read_file"].rules!("o/r", { path }).human;
for (const p of [".env", "web/.env.local", "deploy/server.pem", "id_rsa"]) assert.ok(human(p), p);
for (const p of [".env.example", "src/env.ts", "src/key.ts", "README.md"]) assert.ok(!human(p), p);

console.log("vault checks passed");
