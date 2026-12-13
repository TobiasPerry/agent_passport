#!/usr/bin/env node
/**
 * Agent Passport CLI — Policy-as-Code (.passport) & Offline Credential Verifier.
 *
 * Usage:
 *   node examples/passport-cli.mjs export [out.passport]
 *   node examples/passport-cli.mjs diff <file.passport>
 *   node examples/passport-cli.mjs sync <file.passport> [--yes]   (diff and sync need HUMAN_KEY)
 *   node examples/passport-cli.mjs verify <file.passport.signed.json>
 */

import fs from "node:fs";
import path from "node:path";

const AUTHORITY_URL = (
  process.env.PASSPORT_AUTHORITY_URL || "http://localhost:3000"
).replace(/\/$/, "");

const [command, fileArg, ...restArgs] = process.argv.slice(2);

function usage() {
  console.log(`Agent Passport CLI (Authority: ${AUTHORITY_URL})

Commands:
  export [output.passport]         Export zero-secret .passport YAML from Authority
  diff <file.passport>             Preview security diff (high-risk flags) before syncing
  sync <file.passport> [--yes]     Apply .passport roles/agents/upstreams (--yes approves high-risk)
  verify <artifact.signed.json>    Verify a .passport.signed Ed25519 credential artifact
`);
}

async function main() {
  if (!command || command === "-h" || command === "--help") {
    usage();
    process.exit(0);
  }

  if (command === "export") {
    const res = await fetch(`${AUTHORITY_URL}/api/policy/passport-file`);
    const yaml = await res.text();
    if (!res.ok) throw new Error(`Export failed (${res.status}): ${yaml}`);
    if (fileArg) {
      fs.writeFileSync(path.resolve(fileArg), yaml, "utf8");
      console.log(`Exported zero-secret manifest to ${fileArg}`);
    } else {
      process.stdout.write(yaml);
    }
    return;
  }

  if (command === "diff" || command === "sync") {
    if (!fileArg) {
      console.error(`Missing <file.passport> argument for '${command}'`);
      process.exit(1);
    }
    const content = fs.readFileSync(path.resolve(fileArg), "utf8");
    const allowHighRisk = restArgs.includes("--yes") || restArgs.includes("-y");
    const dryRun = command === "diff";

    const res = await fetch(`${AUTHORITY_URL}/api/policy/passport-file`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.HUMAN_KEY ?? ""}`,
      },
      body: JSON.stringify({
        content,
        dry_run: dryRun,
        allow_high_risk: allowHighRisk,
      }),
    });
    const data = await res.json();

    if (data.diff) {
      console.log(`\nSecurity Diff for ${fileArg}:`);
      for (const item of data.diff.items) {
        const badge = item.risk.toUpperCase().padEnd(6);
        console.log(
          `  [${badge}] ${item.change.toUpperCase().padEnd(9)} ${item.kind}:${item.id} — ${item.summary}`
        );
      }
      if (data.diff.warnings.length > 0) {
        console.log("\nWarnings:");
        for (const w of data.diff.warnings) {
          console.log(`  ! ${w}`);
        }
      }
    }

    if (!res.ok) {
      console.error(`\nBlocked (${res.status}): ${data.error}`);
      if (res.status === 409) {
        console.error("Re-run with --yes to explicitly approve high-risk policy changes.");
      }
      process.exit(1);
    }

    if (dryRun) {
      console.log("\nDry-run complete (no changes applied).");
    } else {
      console.log(
        `\nSynced! Roles: [${data.applied_roles.join(", ")}], Upstreams: [${data.applied_upstreams.join(", ")}], Agents: [${data.applied_agents.join(", ")}]`
      );
    }
    return;
  }

  if (command === "verify") {
    if (!fileArg) {
      console.error("Missing <artifact.signed.json> argument");
      process.exit(1);
    }
    const raw = JSON.parse(fs.readFileSync(path.resolve(fileArg), "utf8"));
    const res = await fetch(`${AUTHORITY_URL}/api/policy/verify-artifact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(raw),
    });
    const data = await res.json();
    console.log(JSON.stringify(data, null, 2));
    if (!res.ok || !data.valid) process.exit(1);
    return;
  }

  console.error(`Unknown command: ${command}`);
  usage();
  process.exit(1);
}

main().catch((err) => {
  console.error("CLI error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
