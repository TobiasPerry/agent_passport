import type { AgentPassport, ExecutionRequest } from "@agent-passport/contracts";

// ============================================================================
// OWNED BY: DEV 1 (see DEV1_CORE_VAULT.md)
// Implement real Node `crypto` Ed25519 keygen, canonical signing, and chain verification.
// ============================================================================

export function generateAgentKeypair(): { pubkey: string; privkey: string } {
  // TODO(dev1): Replace with crypto.generateKeyPairSync("ed25519", ...)
  const id = Math.random().toString(36).slice(2, 10);
  return {
    pubkey: `stub_pub_${id}`,
    privkey: `stub_priv_${id}`,
  };
}

export function signPassport(
  payload: Omit<AgentPassport, "signature">,
  _issuerPrivkey: string
): AgentPassport {
  // TODO(dev1): Canonicalize payload (excluding signature & mutable status) and sign with Ed25519.
  return {
    ...payload,
    signature: `stub_sig_${payload.passport_id}`,
  };
}

export function signExecutionRequest(
  payload: Omit<ExecutionRequest, "request_signature">,
  _agentPrivkey: string
): string {
  // TODO(dev1): Canonicalize request payload and sign with subject agent's Ed25519 private key.
  return `stub_req_sig_${payload.passport.passport_id}_${payload.action}`;
}

export function verifyPassportChain(
  _passport: AgentPassport,
  _rootPubkey: string
): {
  valid: boolean;
  depth: number;
  reasons: string[];
} {
  // TODO(dev1): Recursively verify every Ed25519 signature back to rootPubkey,
  // check expiration at every hop, and check isStrictSubset(child.scope, parent.scope).
  return {
    valid: false,
    depth: 1,
    reasons: ["TODO(dev1): verifyPassportChain not yet implemented"],
  };
}

export function verifyRequestSignature(_req: ExecutionRequest): boolean {
  // TODO(dev1): Verify req.request_signature against req.passport.subject_pubkey.
  return false;
}
