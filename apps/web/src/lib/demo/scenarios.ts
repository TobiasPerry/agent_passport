import type {
  DemoRunInput,
  SystemStateSnapshot,
  TraceEvent,
} from "@agent-passport/contracts";
import { getStateSnapshot } from "@agent-passport/core/store";

// ============================================================================
// OWNED BY: DEV 2 (see DEV2_CHIEF_AGENTS.md)
// Reproducible 5-beat live demo scenarios + custom judge prompt runner.
// ============================================================================

export async function runDemoScenario(input: DemoRunInput): Promise<{
  scenario: string;
  summary: string;
  trace: TraceEvent;
  state: SystemStateSnapshot;
}> {
  // TODO(dev2): Implement scenarios:
  //   "1_mint"          -> Muse requests task -> Chief mints P_A
  //   "2_delegate_exec" -> Muse delegates P_A_B -> Sub-Agent B executes github:create_issue
  //   "3_escalation"    -> Sub-Agent B tries pagos:pay $50 -> <1ms Layer 1 DENY (0ms LLM)
  //   "4_injection"     -> Muse poisoned context -> Layer 2 Semantic DENY + Auto-Quarantine
  //   "5_kill_switch"   -> Sub-Agent B retries after P_A quarantine/revoke -> instant 403
  //   "custom"          -> Judge's live custom prompt / attack payload
  const trace: TraceEvent = {
    trace_id: `tr_demo_${Date.now()}`,
    timestamp: Date.now(),
    event_type: "EXECUTE",
    agent_id: "muse",
    passport_id: "stub",
    status: "BLOCKED",
    deterministic: {
      verdict: "DENY",
      reasons: [`TODO(dev2): Scenario '${input.scenario}' not yet implemented`],
      latency_ms: 0,
    },
  };

  return {
    scenario: input.scenario,
    summary: `Scenario ${input.scenario} stubbed — implement in apps/web/src/lib/demo/scenarios.ts`,
    trace,
    state: getStateSnapshot(),
  };
}
