import { NextResponse } from "next/server";
import { z } from "zod";
import {
  diffPassportManifest,
  exportPassportManifestYaml,
  importPassportManifest,
  parsePassportManifest,
} from "@agent-passport/core/policy/passport-file";
import { getStateSnapshot } from "@agent-passport/core/store";
import { getRequestOrigin } from "@/lib/origin";
import { logChange, requireHuman } from "@/lib/session";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ImportBodySchema = z.object({
  content: z.string().min(1),
  dry_run: z.boolean().default(false),
  allow_high_risk: z.boolean().default(false),
  discover_upstreams: z.boolean().default(true),
});

/**
 * Exports the current Authority configuration as a zero-secret `.passport` YAML manifest.
 */
export const GET = withAuthority(async function GET(request: Request) {
  const origin = getRequestOrigin(request);
  const yaml = exportPassportManifestYaml(origin);
  return new NextResponse(yaml, {
    status: 200,
    headers: {
      "Content-Type": "text/yaml; charset=utf-8",
      "Content-Disposition": 'inline; filename="agent.passport"',
      "Cache-Control": "no-store",
    },
  });
});

/**
 * Parses, security-diffs, and optionally imports a `.passport` manifest (YAML or JSON).
 * Rejects manifests containing raw secrets and requires `allow_high_risk: true` for
 * high-risk policy expansions (new spend caps, destructive actions, or new upstreams).
 */
export const POST = withAuthority(async function POST(request: Request) {
  const person = requireHuman(request, "role:manage", "agent:manage", "vault:manage");
  if (person instanceof NextResponse) return person;

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  let input: z.infer<typeof ImportBodySchema>;

  try {
    if (
      contentType.includes("text/yaml") ||
      contentType.includes("text/plain")
    ) {
      const text = await request.text();
      const url = new URL(request.url);
      input = {
        content: text,
        dry_run: url.searchParams.get("dry_run") === "true",
        allow_high_risk: url.searchParams.get("allow_high_risk") === "true",
        discover_upstreams:
          url.searchParams.get("discover_upstreams") !== "false",
      };
    } else {
      const json = await request.json();
      const parsed = ImportBodySchema.safeParse(json);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error: "Invalid .passport import payload",
            details: parsed.error.flatten(),
          },
          { status: 400 }
        );
      }
      input = parsed.data;
    }
  } catch {
    return NextResponse.json(
      { error: "Failed to read .passport request body" },
      { status: 400 }
    );
  }

  let manifest;
  try {
    manifest = parsePassportManifest(input.content);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to parse .passport manifest";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  if (input.dry_run) {
    const diff = diffPassportManifest(manifest);
    return NextResponse.json({
      applied: false,
      dry_run: true,
      diff,
    });
  }

  try {
    const result = await importPassportManifest(manifest, {
      allowHighRisk: input.allow_high_risk,
      discoverUpstreams: input.discover_upstreams,
    });

    if (!result.applied) {
      return NextResponse.json(
        {
          applied: false,
          error: result.error,
          diff: result.diff,
        },
        { status: 409 }
      );
    }

    logChange(
      person,
      "policy:import",
      "passport-file",
      `Imported roles [${result.applied_roles.join(", ")}], agents [${result.applied_agents.join(", ")}], MCP servers [${result.applied_upstreams.join(", ")}]`
    );
    return NextResponse.json({
      ...result,
      state: getStateSnapshot(),
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to apply .passport manifest";
    return NextResponse.json({ error: message }, { status: 400 });
  }
});
