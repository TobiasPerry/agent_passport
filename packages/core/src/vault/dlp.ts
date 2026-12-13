// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Server-only outbound DLP / secret exfiltration scanner for Vault Proxy.
// NEVER logs or returns matched secret values — only category + field path.
// ============================================================================

export interface DlpFinding {
  category: string;
  field: string;
}

export interface DlpScanResult {
  ok: boolean;
  findings: DlpFinding[];
}

interface SecretRule {
  category: string;
  pattern: RegExp;
}

const SECRET_RULES: readonly SecretRule[] = [
  {
    category: "github_token",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{16,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  },
  {
    category: "api_secret_key",
    pattern: /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{16,})\b/,
  },
  {
    category: "aws_access_key",
    pattern: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    category: "private_key_block",
    pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  },
  {
    category: "jwt_token",
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    category: "us_ssn",
    pattern: /\b(?!000|666|9\d{2})\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/,
  },
];

function scanString(
  text: string,
  fieldPath: string,
  extraSecrets: readonly string[],
  findings: DlpFinding[],
  seenKeys: Set<string>
): void {
  const pushFinding = (category: string) => {
    const dedupeKey = `${category}:${fieldPath}`;
    if (!seenKeys.has(dedupeKey)) {
      seenKeys.add(dedupeKey);
      findings.push({ category, field: fieldPath });
    }
  };

  for (const secret of extraSecrets) {
    if (secret.length >= 8 && text.includes(secret)) {
      pushFinding("vault_secret_exfiltration");
    }
  }

  for (const rule of SECRET_RULES) {
    if (rule.pattern.test(text)) {
      pushFinding(rule.category);
    }
  }
}

function walkValue(
  value: unknown,
  fieldPath: string,
  extraSecrets: readonly string[],
  findings: DlpFinding[],
  seenKeys: Set<string>,
  depth = 0
): void {
  if (depth > 10 || value === null || value === undefined) return;

  if (typeof value === "string") {
    scanString(value, fieldPath, extraSecrets, findings, seenKeys);
    return;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      walkValue(
        value[i],
        `${fieldPath}[${i}]`,
        extraSecrets,
        findings,
        seenKeys,
        depth + 1
      );
    }
    return;
  }

  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = fieldPath ? `${fieldPath}.${k}` : k;
      walkValue(v, nextPath, extraSecrets, findings, seenKeys, depth + 1);
    }
  }
}

/**
 * Scans outbound Vault action parameters (and optional resource) for sensitive
 * credentials, tokens, private keys, JWTs, SSNs, or verbatim Vault secrets.
 */
export function scanOutboundParams(
  params: Record<string, unknown>,
  vaultSecretsToGuard: readonly string[] = []
): DlpScanResult {
  const findings: DlpFinding[] = [];
  const seenKeys = new Set<string>();
  const normalizedSecrets = vaultSecretsToGuard
    .map((s) => s.trim())
    .filter((s) => s.length >= 8);

  walkValue(params, "params", normalizedSecrets, findings, seenKeys);

  return {
    ok: findings.length === 0,
    findings,
  };
}
