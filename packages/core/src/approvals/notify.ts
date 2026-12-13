import { createHmac, timingSafeEqual } from "node:crypto";

// ============================================================================
// Out-of-band Slack Block Kit & Generic Signed Webhook Approval Notifications
// Fire-and-forget safe: never throws or blocks the execution request path.
// ============================================================================

const DISPATCH_TIMEOUT_MS = 5_000;
const SLACK_REPLAY_WINDOW_SECONDS = 300;

export interface ApprovalNotificationParams {
  trace_id: string;
  agent_id: string;
  passport_id: string;
  provider: string;
  action: string;
  resource: string;
  amount_cents?: number;
  reasons: string[];
  semantic_explanation?: string;
  mandate_intent?: string;
}

export interface VerifySlackSignatureInput {
  signingSecret: string;
  timestamp: string | null | undefined;
  rawBody: string;
  signature: string | null | undefined;
  /** Optional clock override in Unix seconds (for deterministic testing). */
  nowSeconds?: number;
}

function formatUsd(amountCents: number): string {
  return `$${(amountCents / 100).toFixed(2)}`;
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 1))}…`;
}

function getAppUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(
    /\/+$/,
    ""
  );
}

function buildSlackBlocks(params: ApprovalNotificationParams, appUrl: string) {
  const amountCents = params.amount_cents ?? 0;
  const reasonParts = [
    ...params.reasons,
    ...(params.semantic_explanation &&
    !params.reasons.includes(params.semantic_explanation)
      ? [params.semantic_explanation]
      : []),
  ]
    .map((r) => r.trim())
    .filter(Boolean);
  const reasonSummary = truncate(
    reasonParts.join(" • ") || "Escalated by Chief policy for human review.",
    1500
  );

  const fields: Array<{ type: "mrkdwn"; text: string }> = [
    { type: "mrkdwn", text: `*Agent:*\n\`${params.agent_id}\`` },
    { type: "mrkdwn", text: `*Action:*\n\`${params.action}\`` },
    { type: "mrkdwn", text: `*Resource:*\n\`${params.resource}\`` },
    { type: "mrkdwn", text: `*Passport:*\n\`${params.passport_id}\`` },
  ];

  if (amountCents > 0) {
    fields.push({
      type: "mrkdwn",
      text: `*Amount:*\n*${formatUsd(amountCents)}*`,
    });
  }

  const buttonValue = JSON.stringify({
    trace_id: params.trace_id,
    passport_id: params.passport_id,
  });

  return [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: "Agent Passport — Approval Required",
        emoji: true,
      },
    },
    {
      type: "section",
      fields,
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Chief's Reason:*\n${reasonSummary}`,
      },
    },
    {
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: `Trace \`${params.trace_id}\` · <${appUrl}|Open Mission Control>`,
        },
      ],
    },
    {
      type: "actions",
      block_id: "ap_approval_actions",
      elements: [
        {
          type: "button",
          action_id: "ap_approve",
          style: "primary",
          text: { type: "plain_text", text: "Approve", emoji: true },
          value: buttonValue,
        },
        {
          type: "button",
          action_id: "ap_deny",
          style: "danger",
          text: { type: "plain_text", text: "Deny", emoji: true },
          value: buttonValue,
        },
        {
          type: "button",
          action_id: "ap_freeze",
          style: "danger",
          text: { type: "plain_text", text: "Freeze Passport", emoji: true },
          value: buttonValue,
        },
      ],
    },
  ];
}

async function sendSlackNotification(
  params: ApprovalNotificationParams,
  appUrl: string
): Promise<void> {
  const slackToken = process.env.SLACK_TOKEN?.trim();
  const slackChannel = process.env.SLACK_APPROVAL_CHANNEL?.trim();
  const slackWebhookUrl = process.env.SLACK_APPROVAL_WEBHOOK_URL?.trim();

  if (!(slackToken && slackChannel) && !slackWebhookUrl) {
    return;
  }

  const amountSuffix =
    params.amount_cents && params.amount_cents > 0
      ? ` (${formatUsd(params.amount_cents)})`
      : "";
  const fallbackText = `Approval required for agent ${params.agent_id}: ${params.action} on ${params.resource}${amountSuffix} [${params.trace_id}]`;
  const blocks = buildSlackBlocks(params, appUrl);

  if (slackToken && slackChannel) {
    await fetch("https://slack.com/api/chat.postMessage", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        Authorization: `Bearer ${slackToken}`,
      },
      body: JSON.stringify({
        channel: slackChannel,
        text: fallbackText,
        blocks,
      }),
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    });
    return;
  }

  if (slackWebhookUrl) {
    await fetch(slackWebhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: fallbackText,
        blocks,
      }),
      signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
    });
  }
}

async function sendGenericWebhookNotification(
  params: ApprovalNotificationParams,
  appUrl: string
): Promise<void> {
  const webhookUrl = process.env.APPROVAL_WEBHOOK_URL?.trim();
  if (!webhookUrl) return;

  const timestamp = String(Math.floor(Date.now() / 1000));
  const approvalUrl = `${appUrl}/api/approvals/${encodeURIComponent(
    params.trace_id
  )}`;

  const payload = {
    event: "approval.requested" as const,
    trace_id: params.trace_id,
    agent_id: params.agent_id,
    passport_id: params.passport_id,
    provider: params.provider,
    action: params.action,
    resource: params.resource,
    amount_cents: params.amount_cents ?? 0,
    reasons: params.reasons,
    approval_url: approvalUrl,
    dashboard_url: appUrl,
  };

  const rawBody = JSON.stringify(payload);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Agent-Passport-Timestamp": timestamp,
  };

  const webhookSecret = process.env.APPROVAL_WEBHOOK_SECRET?.trim();
  if (webhookSecret) {
    const signatureHex = createHmac("sha256", webhookSecret)
      .update(`${timestamp}.${rawBody}`, "utf8")
      .digest("hex");
    headers["X-Agent-Passport-Signature"] = `sha256=${signatureHex}`;
  }

  await fetch(webhookUrl, {
    method: "POST",
    headers,
    body: rawBody,
    signal: AbortSignal.timeout(DISPATCH_TIMEOUT_MS),
  });
}

/**
 * Dispatches out-of-band approval notifications to Slack (Bot API or Incoming Webhook)
 * and/or a configured generic signed webhook. Fire-and-forget safe: never throws.
 */
export async function dispatchApprovalNotification(
  params: ApprovalNotificationParams
): Promise<void> {
  try {
    const appUrl = getAppUrl();
    await Promise.allSettled([
      sendSlackNotification(params, appUrl),
      sendGenericWebhookNotification(params, appUrl),
    ]);
  } catch {
    // Never throw or block the execution request path.
  }
}

/**
 * Verifies Slack's request signing protocol:
 *   v0 = HMAC-SHA256(signingSecret, `v0:${timestamp}:${rawBody}`)
 * Enforces a 5-minute replay window and constant-time comparison.
 */
export function verifySlackSignature({
  signingSecret,
  timestamp,
  rawBody,
  signature,
  nowSeconds,
}: VerifySlackSignatureInput): { ok: boolean; error?: string } {
  const secret = signingSecret?.trim();
  if (!secret) {
    return { ok: false, error: "Slack signing secret is not configured" };
  }

  const ts = timestamp?.trim();
  const sig = signature?.trim();
  if (!ts || !sig) {
    return { ok: false, error: "Missing Slack signature headers" };
  }

  if (!/^\d+$/.test(ts)) {
    return { ok: false, error: "Invalid Slack timestamp header" };
  }

  const parsedTs = Number.parseInt(ts, 10);
  const nowSec = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(parsedTs) || Math.abs(nowSec - parsedTs) > SLACK_REPLAY_WINDOW_SECONDS) {
    return {
      ok: false,
      error: "Slack request timestamp outside 5-minute replay window",
    };
  }

  if (!sig.startsWith("v0=")) {
    return { ok: false, error: "Unsupported Slack signature version" };
  }

  const basestring = `v0:${ts}:${rawBody}`;
  const expected = `v0=${createHmac("sha256", secret)
    .update(basestring, "utf8")
    .digest("hex")}`;

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(sig, "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return { ok: false, error: "Invalid Slack signature" };
  }

  if (!timingSafeEqual(expectedBuf, actualBuf)) {
    return { ok: false, error: "Invalid Slack signature" };
  }

  return { ok: true };
}
