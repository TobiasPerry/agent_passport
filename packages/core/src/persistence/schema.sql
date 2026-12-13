-- ============================================================================
-- Agent Passport — Production PostgreSQL Schema (v1)
-- All secret columns store AES-256-GCM envelopes:
--   enc:v1:<iv_b64url>:<tag_b64url>:<ct_b64url>
-- ============================================================================

CREATE TABLE IF NOT EXISTS workspaces (
  workspace_id         TEXT PRIMARY KEY,
  display_name         TEXT NOT NULL DEFAULT 'Default Workspace',
  root_principal       TEXT NOT NULL,
  root_pubkey          TEXT NOT NULL,
  root_privkey_enc     TEXT NOT NULL,
  github_default_repo  TEXT NOT NULL,
  pagos_balance_cents  BIGINT NOT NULL DEFAULT 100000 CHECK (pagos_balance_cents >= 0),
  pagos_spent_cents    BIGINT NOT NULL DEFAULT 0 CHECK (pagos_spent_cents >= 0),
  mock_mode            BOOLEAN NOT NULL DEFAULT FALSE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Atomic state snapshot table used by PostgresSyncMirror write-through hook.
-- All sensitive fields inside `payload` are AES-256-GCM encrypted envelopes.
CREATE TABLE IF NOT EXISTS kv_state (
  workspace_id         TEXT PRIMARY KEY,
  schema_version       INTEGER NOT NULL DEFAULT 1,
  payload              JSONB NOT NULL,
  updated_at           BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_secrets (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  secret_key           TEXT NOT NULL,
  ciphertext           TEXT NOT NULL,
  key_version          INTEGER NOT NULL DEFAULT 1,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, secret_key)
);

CREATE TABLE IF NOT EXISTS upstream_mcp_servers (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  upstream_id          TEXT NOT NULL,
  display_name         TEXT NOT NULL,
  url                  TEXT NOT NULL,
  domain               TEXT NOT NULL,
  auth_header_name     TEXT NOT NULL DEFAULT 'Authorization',
  auth_header_enc      TEXT NOT NULL DEFAULT '',
  secret_env           TEXT,
  allowed_tools        JSONB NOT NULL DEFAULT '[]'::jsonb,
  blocked_tools        JSONB NOT NULL DEFAULT '[]'::jsonb,
  discovered_tools     JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_synced_at       BIGINT,
  enabled              BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, upstream_id)
);

CREATE TABLE IF NOT EXISTS roles (
  workspace_id            TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  role_id                 TEXT NOT NULL,
  display_name            TEXT NOT NULL,
  description             TEXT NOT NULL DEFAULT '',
  autonomy_level          TEXT NOT NULL,
  mode                    TEXT NOT NULL DEFAULT 'grant' CHECK (mode IN ('grant', 'restrict')),
  principal_types         JSONB NOT NULL DEFAULT '["agent","sub_agent"]'::jsonb,
  capabilities            JSONB,
  denied_capabilities     JSONB,
  ceiling_scope           JSONB NOT NULL,
  scope_restrictions      JSONB,
  allowed_child_roles     JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_delegation_depth    INTEGER NOT NULL DEFAULT 0,
  max_ttl_seconds         INTEGER NOT NULL DEFAULT 1800,
  semantic_risk_threshold INTEGER NOT NULL DEFAULT 55,
  active                  BOOLEAN NOT NULL DEFAULT TRUE,
  version                 INTEGER NOT NULL DEFAULT 1,
  revoked_before_version  INTEGER NOT NULL DEFAULT 0,
  is_custom               BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, role_id)
);

CREATE TABLE IF NOT EXISTS agents (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  agent_id             TEXT NOT NULL,
  display_name         TEXT NOT NULL,
  pubkey               TEXT NOT NULL,
  privkey_enc          TEXT NOT NULL DEFAULT '',
  role_id              TEXT,
  role_ids             JSONB NOT NULL DEFAULT '[]'::jsonb,
  status               TEXT NOT NULL DEFAULT 'ACTIVE',
  policy_version       INTEGER NOT NULL DEFAULT 1,
  auth_method          TEXT NOT NULL DEFAULT 'ed25519',
  ceiling_scope        JSONB NOT NULL,
  ceiling_custom       BOOLEAN NOT NULL DEFAULT FALSE,
  ceiling_override     JSONB,
  house_rules          JSONB,
  cimd_client_id       TEXT,
  is_sub_agent         BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, agent_id)
);

CREATE INDEX IF NOT EXISTS idx_agents_cimd_client
  ON agents (workspace_id, cimd_client_id)
  WHERE cimd_client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS passports (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  passport_id          TEXT NOT NULL,
  parent_passport_id   TEXT,
  issuer_id            TEXT NOT NULL,
  subject_agent_id     TEXT NOT NULL,
  subject_pubkey       TEXT NOT NULL,
  mandate_intent       TEXT NOT NULL,
  scope                JSONB NOT NULL,
  issued_at            BIGINT NOT NULL,
  expires_at           BIGINT NOT NULL,
  status               TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED', 'QUARANTINED', 'EXPIRED')),
  signature            TEXT NOT NULL,
  payload              JSONB NOT NULL,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, passport_id)
);

CREATE INDEX IF NOT EXISTS idx_passports_parent
  ON passports (workspace_id, parent_passport_id)
  WHERE parent_passport_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_passports_subject
  ON passports (workspace_id, subject_agent_id, status);

CREATE TABLE IF NOT EXISTS revocations (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  passport_id          TEXT NOT NULL,
  status               TEXT NOT NULL CHECK (status IN ('REVOKED', 'QUARANTINED')),
  reason               TEXT NOT NULL DEFAULT '',
  revoked_by           TEXT,
  revoked_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, passport_id)
);

CREATE TABLE IF NOT EXISTS used_nonces (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  nonce                TEXT NOT NULL,
  seen_at              BIGINT NOT NULL,
  expires_at           BIGINT NOT NULL,
  PRIMARY KEY (workspace_id, nonce)
);

CREATE INDEX IF NOT EXISTS idx_used_nonces_expires_at
  ON used_nonces (workspace_id, expires_at);

CREATE TABLE IF NOT EXISTS quota_counters (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  passport_id          TEXT NOT NULL,
  calls                BIGINT NOT NULL DEFAULT 0 CHECK (calls >= 0),
  spent_cents          BIGINT NOT NULL DEFAULT 0 CHECK (spent_cents >= 0),
  last_used_at         BIGINT,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, passport_id)
);

CREATE TABLE IF NOT EXISTS audit_traces (
  workspace_id         TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
  trace_id             TEXT NOT NULL,
  seq                  BIGSERIAL NOT NULL,
  passport_id          TEXT,
  agent_id             TEXT,
  event_type           TEXT NOT NULL,
  status               TEXT NOT NULL,
  prev_hash            TEXT,
  event_hash           TEXT,
  signature            TEXT,
  payload              JSONB NOT NULL,
  request_text_enc     TEXT,
  created_at           BIGINT NOT NULL,
  PRIMARY KEY (workspace_id, trace_id)
);

CREATE INDEX IF NOT EXISTS idx_audit_traces_workspace_seq
  ON audit_traces (workspace_id, seq DESC);

CREATE INDEX IF NOT EXISTS idx_audit_traces_passport
  ON audit_traces (workspace_id, passport_id)
  WHERE passport_id IS NOT NULL;
