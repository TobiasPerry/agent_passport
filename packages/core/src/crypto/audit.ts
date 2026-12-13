import { createHash } from "node:crypto";
import type { TraceEvent } from "@agent-passport/contracts";
import { canonicalJson, signText, verifyText } from "./passport";

// The log: the Authority signs every event and each event carries the hash of the one before,
// so editing, deleting or reordering an entry is noticed.

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const hashEvent = (e: TraceEvent) => sha256(canonicalJson(e));

export function sealEvent(event: TraceEvent, previous: TraceEvent | undefined, rootPrivkey: string): TraceEvent {
  const body = { ...event, prev_hash: previous ? hashEvent(previous) : "first" };
  return { ...body, authority_signature: signText(canonicalJson(body), rootPrivkey) };
}

/**
 * `log` is newest first, as the store keeps it. Dropping the newest entries leaves a shorter log
 * that is still valid, so compare `head` with one noted earlier to catch that.
 */
export function verifyLog(
  log: readonly TraceEvent[],
  rootPubkey: string
): { intact: boolean; checked: number; head?: string; problems: string[] } {
  const problems = log.flatMap((event, i) => {
    const { authority_signature, ...body } = event;
    const older = log[i + 1];
    const expected = older ? hashEvent(older) : "first";
    return [
      ...(verifyText(canonicalJson(body), authority_signature ?? "", rootPubkey) ? [] : [`${event.trace_id} was changed`]),
      ...(event.prev_hash === expected ? [] : [`An event next to ${event.trace_id} was changed, removed or moved`]),
    ];
  });
  return { intact: !problems.length, checked: log.length, head: log[0] && hashEvent(log[0]), problems };
}
