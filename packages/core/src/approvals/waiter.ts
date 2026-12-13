import type { ExecutionResult, TraceEvent } from "@agent-passport/contracts";

// ============================================================================
// In-process approval resolution bus attached to globalThis so Next.js HMR
// shares waiters and recent resolutions across route handlers.
// ============================================================================

const RESOLUTION_TTL_MS = 10 * 60_000;
const MAX_STORED_RESOLUTIONS = 500;
const MAX_WAIT_MS = 55_000;

export interface ApprovalResolutionPayload {
  trace_id: string;
  status: "APPROVED" | "BLOCKED";
  decision?: "APPROVE" | "REJECT" | "FREEZE";
  approver_id?: string;
  resolved_at: number;
  trace: TraceEvent;
  execution?: ExecutionResult;
}

interface StoredResolution {
  payload: ApprovalResolutionPayload;
  expires_at: number;
}

type WaiterCallback = (payload: ApprovalResolutionPayload) => void;

interface ApprovalWaiterBus {
  resolutions: Map<string, StoredResolution>;
  waiters: Map<string, Set<WaiterCallback>>;
}

declare global {
  // eslint-disable-next-line no-var
  var __agentPassportApprovalWaiters: ApprovalWaiterBus | undefined;
}

function getBus(): ApprovalWaiterBus {
  if (!globalThis.__agentPassportApprovalWaiters) {
    globalThis.__agentPassportApprovalWaiters = {
      resolutions: new Map(),
      waiters: new Map(),
    };
  }
  const bus = globalThis.__agentPassportApprovalWaiters;
  if (!bus.resolutions) bus.resolutions = new Map();
  if (!bus.waiters) bus.waiters = new Map();
  return bus;
}

function pruneResolutions(bus: ApprovalWaiterBus, now: number): void {
  for (const [traceId, entry] of bus.resolutions.entries()) {
    if (now >= entry.expires_at) {
      bus.resolutions.delete(traceId);
    }
  }
  while (bus.resolutions.size > MAX_STORED_RESOLUTIONS) {
    const oldestKey = bus.resolutions.keys().next().value;
    if (oldestKey === undefined) break;
    bus.resolutions.delete(oldestKey);
  }
}

/**
 * Records a terminal approval resolution (with 10-minute TTL in a bounded map)
 * and immediately wakes all in-flight waiters for `traceId`.
 */
export function recordApprovalResolution(
  traceId: string,
  payload: ApprovalResolutionPayload
): void {
  const bus = getBus();
  const now = Date.now();
  pruneResolutions(bus, now);

  bus.resolutions.delete(traceId);
  bus.resolutions.set(traceId, {
    payload,
    expires_at: now + RESOLUTION_TTL_MS,
  });

  if (bus.resolutions.size > MAX_STORED_RESOLUTIONS) {
    pruneResolutions(bus, now);
  }

  const listeners = bus.waiters.get(traceId);
  if (listeners && listeners.size > 0) {
    bus.waiters.delete(traceId);
    for (const listener of listeners) {
      try {
        listener(payload);
      } catch {
        // Never allow one waiter callback to prevent waking others.
      }
    }
  }
}

/**
 * Returns the cached approval resolution for `traceId` if it exists and has not expired.
 */
export function getApprovalResolution(
  traceId: string
): ApprovalResolutionPayload | undefined {
  const bus = getBus();
  const entry = bus.resolutions.get(traceId);
  if (!entry) return undefined;
  if (Date.now() >= entry.expires_at) {
    bus.resolutions.delete(traceId);
    return undefined;
  }
  return entry.payload;
}

/**
 * Waits for `traceId` to resolve, returning immediately if already resolved.
 * Clamps wait duration to `Math.min(timeoutMs, 55_000)` ms and resolves `null` on timeout.
 */
export function waitForApprovalResolution(
  traceId: string,
  timeoutMs: number
): Promise<ApprovalResolutionPayload | null> {
  const existing = getApprovalResolution(traceId);
  if (existing) return Promise.resolve(existing);

  const clampedMs = Number.isFinite(timeoutMs)
    ? Math.max(0, Math.min(Math.floor(timeoutMs), MAX_WAIT_MS))
    : 0;
  if (clampedMs <= 0) return Promise.resolve(null);

  const bus = getBus();
  return new Promise<ApprovalResolutionPayload | null>((resolve) => {
    let settled = false;

    const cleanup = (listener: WaiterCallback, timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      const set = bus.waiters.get(traceId);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          bus.waiters.delete(traceId);
        }
      }
    };

    const onResolve: WaiterCallback = (payload) => {
      if (settled) return;
      settled = true;
      cleanup(onResolve, timer);
      resolve(payload);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup(onResolve, timer);
      resolve(null);
    }, clampedMs);

    let set = bus.waiters.get(traceId);
    if (!set) {
      set = new Set<WaiterCallback>();
      bus.waiters.set(traceId, set);
    }
    set.add(onResolve);
  });
}
