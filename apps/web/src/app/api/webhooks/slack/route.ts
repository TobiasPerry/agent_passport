import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import type { TraceEvent } from "@agent-passport/contracts";
import { asPerson } from "@agent-passport/core/auth/identify";
import {
  recordApprovalResolution,
  resolveApprovalDecision,
  verifySlackSignature,
} from "@agent-passport/core/chief/runtime";
import {
  appendTrace,
  getPassport,
  getPendingApproval,
  popPendingApproval,
  revokePassport,
} from "@agent-passport/core/store";
import { withAuthority } from "@/lib/authority";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface SlackBlockAction {
  action_id?: string;
  value?: string;
}

interface SlackInteractionPayload {
  type?: string;
  user?: {
    id?: string;
    username?: string;
    name?: string;
  };
  actions?: SlackBlockAction[];
}

interface ActionButtonValue {
  trace_id?: string;
  passport_id?: string;
}

function slackDecisionResponse(params: {
  headline: string;
  summary: string;
  actor: string;
  traceId?: string;
  passportId?: string;
  externalUrl?: string;
}) {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
  const fields: Array<{ type: "mrkdwn"; text: string }> = [
    { type: "mrkdwn", text: `*Decided By:*\n${params.actor}` },
  ];
  if (params.traceId) {
    fields.push({ type: "mrkdwn", text: `*Trace:*\n\`${params.traceId}\`` });
  }
  if (params.passportId) {
    fields.push({
      type: "mrkdwn",
      text: `*Passport:*\n\`${params.passportId}\``,
    });
  }

  const contextLinks = [`<${appUrl}|Open Mission Control>`];
  if (params.externalUrl) {
    contextLinks.push(`<${params.externalUrl}|View External Result>`);
  }

  const text = `${params.headline} — ${params.summary}`;
  return NextResponse.json({
    replace_original: true,
    text,
    blocks: [
      {
        type: "header",
        text: {
          type: "plain_text",
          text: params.headline,
          emoji: true,
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: params.summary,
        },
      },
      {
        type: "section",
        fields,
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: contextLinks.join(" · "),
          },
        ],
      },
    ],
  });
}

export const POST = withAuthority(async function POST(request: Request) {
  const signingSecret = process.env.SLACK_SIGNING_SECRET?.trim();
  if (!signingSecret) {
    return NextResponse.json(
      { error: "SLACK_SIGNING_SECRET is not configured" },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const verified = verifySlackSignature({
    signingSecret,
    timestamp: request.headers.get("x-slack-request-timestamp"),
    rawBody,
    signature: request.headers.get("x-slack-signature"),
  });
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.error ?? "Invalid Slack signature" },
      { status: 401 }
    );
  }

  const form = new URLSearchParams(rawBody);
  const rawPayload = form.get("payload");
  if (!rawPayload) {
    return NextResponse.json(
      { error: "Missing Slack payload field" },
      { status: 400 }
    );
  }

  let payload: SlackInteractionPayload;
  try {
    payload = JSON.parse(rawPayload) as SlackInteractionPayload;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON in Slack payload" },
      { status: 400 }
    );
  }

  if (payload.type !== "block_actions") {
    return NextResponse.json({ ok: true });
  }

  const action = payload.actions?.[0];
  const actionId = action?.action_id;
  if (
    actionId !== "ap_approve" &&
    actionId !== "ap_deny" &&
    actionId !== "ap_freeze"
  ) {
    return NextResponse.json(
      { error: `Unsupported Slack action '${actionId ?? "unknown"}'` },
      { status: 400 }
    );
  }

  let value: ActionButtonValue = {};
  if (action?.value) {
    try {
      value = JSON.parse(action.value) as ActionButtonValue;
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON in Slack action value" },
        { status: 400 }
      );
    }
  }

  const traceId = value.trace_id?.trim();
  const slackUserId = payload.user?.id?.trim() || "unknown";
  const slackUsername =
    payload.user?.username?.trim() || payload.user?.name?.trim() || slackUserId;
  const approverId = `human:slack:${slackUserId}`;
  const actorLabel = `@${slackUsername} (\`${approverId}\`)`;

  if (actionId === "ap_approve") {
    if (!traceId) {
      return NextResponse.json(
        { error: "Missing trace_id in Slack action value" },
        { status: 400 }
      );
    }

    const result = await resolveApprovalDecision(traceId, "APPROVE", approverId);
    const detail =
      result.execution?.summary ||
      result.trace.result_preview ||
      result.trace.deterministic.reasons.join("; ");

    if (result.trace.status === "APPROVED") {
      return slackDecisionResponse({
        headline: "Approved & Executed",
        summary: detail || "Action approved and executed via Vault.",
        actor: actorLabel,
        traceId,
        passportId: result.trace.passport_id,
        externalUrl: result.execution?.external_url ?? result.trace.external_url,
      });
    }

    if (result.trace.status === "PENDING_APPROVAL") {
      return slackDecisionResponse({
        headline: "Approval Vote Recorded (Awaiting Quorum)",
        summary: detail || "Additional approver required to reach quorum.",
        actor: actorLabel,
        traceId,
        passportId: result.trace.passport_id,
      });
    }

    return slackDecisionResponse({
      headline: "Approval Could Not Execute",
      summary: detail || "Action was blocked during re-evaluation.",
      actor: actorLabel,
      traceId,
      passportId: result.trace.passport_id,
    });
  }

  if (actionId === "ap_deny") {
    if (!traceId) {
      return NextResponse.json(
        { error: "Missing trace_id in Slack action value" },
        { status: 400 }
      );
    }

    const result = await resolveApprovalDecision(traceId, "REJECT", approverId);
    const detail = result.trace.deterministic.reasons.join("; ");
    return slackDecisionResponse({
      headline: "Action Denied",
      summary: detail || `Refused by @${slackUsername}.`,
      actor: actorLabel,
      traceId,
      passportId: result.trace.passport_id,
    });
  }

  // actionId === "ap_freeze"
  const pendingReq = traceId ? getPendingApproval(traceId) : undefined;
  const passportId =
    value.passport_id?.trim() || pendingReq?.passport.passport_id;
  if (!passportId || passportId === "unassigned") {
    return NextResponse.json(
      { error: "Missing passport_id to freeze" },
      { status: 400 }
    );
  }

  const t0 = performance.now();
  const reason = `Frozen from Slack by @${slackUsername} (${approverId})`;
  const existing = getPassport(passportId);
  const { revoked_ids } = revokePassport(passportId, reason);
  const latency_ms = Number(Math.max(0.01, performance.now() - t0).toFixed(2));

  const revokeTrace: TraceEvent = {
    trace_id: `tr_revoke_${randomUUID()}`,
    timestamp: Date.now(),
    event_type: "REVOKE",
    ...asPerson(approverId),
    ...(traceId ? { ref_trace_id: traceId } : {}),
    agent_id:
      existing?.subject_agent_id ??
      pendingReq?.passport.subject_agent_id ??
      "unknown",
    passport_id: passportId,
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [
        `${reason} — invalidated ${revoked_ids.length} passport(s): ${revoked_ids.join(", ") || passportId}`,
      ],
      latency_ms,
    },
  };
  appendTrace(revokeTrace);

  if (traceId && pendingReq) {
    popPendingApproval(traceId);
    recordApprovalResolution(traceId, {
      trace_id: traceId,
      status: "BLOCKED",
      decision: "FREEZE",
      approver_id: approverId,
      resolved_at: Date.now(),
      trace: revokeTrace,
    });
  }

  return slackDecisionResponse({
    headline: "Passport Frozen (Kill Switch Triggered)",
    summary: `Revoked ${revoked_ids.length || 1} passport(s) in cascade: \`${revoked_ids.join("`, `") || passportId}\`.`,
    actor: actorLabel,
    traceId,
    passportId,
  });
});
