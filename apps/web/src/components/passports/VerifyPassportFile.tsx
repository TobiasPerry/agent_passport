"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Check a signed passport file someone handed you. All checking happens server-side:
// POST /api/policy/verify-artifact verifies the signatures and whether it was revoked here.

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, FileCheck2, Upload, X, XCircle } from "lucide-react";
import { passportNumberFor } from "@/components/ChromePassportCard";
import { money, stampDate } from "@/lib/passports";
import { describeAction } from "@/lib/upstreamGrants";

interface VerifyResult {
  valid: boolean;
  offline_crypto?: {
    valid: boolean;
    depth: number;
    reasons: string[];
    summary?: {
      passport_id: string;
      subject_agent_id: string;
      expires_at: number;
      max_spend_cents: number;
      actions: string[];
    };
  };
  live_authority_status?: { active: boolean; status: string; reason?: string };
  error?: string;
}

export function VerifyPassportFile({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const check = async (raw: string) => {
    setResult(null);
    setProblem(null);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      setProblem("That isn't a passport file. It should be the .passport.signed.json you exported.");
      return;
    }
    setChecking(true);
    try {
      const res = await fetch("/api/policy/verify-artifact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      // 422 is a real answer: the file was read and is not valid.
      const data = (await res.json()) as VerifyResult;
      if (!res.ok && res.status !== 422) throw new Error(data.error || `HTTP ${res.status}`);
      setResult(data);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Could not check the file");
    } finally {
      setChecking(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    const raw = await file.text();
    setFileName(file.name);
    setText(raw);
    await check(raw);
  };

  const summary = result?.offline_crypto?.summary;
  const live = result?.live_authority_status;
  const reasons = [
    ...(result?.offline_crypto?.reasons ?? []),
    ...(live && !live.active ? [live.reason ?? `This passport is ${live.status.toLowerCase()} here`] : []),
  ];
  const services = summary
    ? [...new Set(summary.actions.map((a) => (a.startsWith("mcp:") ? "Connected systems" : describeAction(a).service)))]
    : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="verify-passport-title"
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-[18px] border border-line bg-canvas text-ink shadow-[0_24px_60px_-20px_rgba(11,11,12,0.35)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-5">
          <div className="flex flex-col gap-1">
            <h2 id="verify-passport-title" className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.02em]">
              <FileCheck2 className="h-4 w-4 text-muted" /> Check a passport file
            </h2>
            <p className="text-[13.5px] leading-5 text-muted">
              Confirms the signatures back to the issuer, that no sub-passport got more than its parent, and that
              it hasn&apos;t expired or been revoked here.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-[6px] p-1 text-muted hover:bg-surface hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 overflow-y-auto px-6 py-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => void onFile(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="flex h-10 items-center gap-2 rounded-[9px] border border-line px-4 text-[14px] font-semibold hover:bg-surface"
            >
              <Upload className="h-3.5 w-3.5" /> Choose file
            </button>
            <span className="truncate text-[13px] text-muted">{fileName ?? "or paste its contents below"}</span>
          </div>

          <label className="flex flex-col gap-1.5 text-[13px] font-medium text-muted">
            File contents
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setFileName(null);
              }}
              rows={5}
              spellCheck={false}
              placeholder='{ "format": "agent-passport/v1", … }'
              className="resize-y rounded-[9px] border border-line bg-canvas p-3 font-mono text-[12px] leading-[1.5] text-ink placeholder:text-faint focus:border-ink focus:outline-none"
            />
          </label>

          {problem && (
            <p className="rounded-[10px] border border-block-line bg-block-soft px-3.5 py-2.5 text-[13.5px] text-block" role="alert">
              {problem}
            </p>
          )}

          {result && (
            <div
              className={`flex flex-col gap-3 rounded-[12px] border p-4 ${result.valid ? "border-line bg-surface" : "border-block-line bg-block-soft"}`}
              role="status"
            >
              <span className={`flex items-center gap-2 text-[15px] font-semibold ${result.valid ? "text-ink" : "text-block"}`}>
                {result.valid ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
                {result.valid ? "Valid passport" : "Not valid"}
              </span>
              {summary && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-[13.5px]">
                  <dt className="text-muted">Passport</dt>
                  <dd className="font-mono text-[12.5px]">{passportNumberFor(summary.passport_id)}</dd>
                  <dt className="text-muted">Holder</dt>
                  <dd>{summary.subject_agent_id}</dd>
                  <dt className="text-muted">Visas</dt>
                  <dd>{services.join(", ") || "None"}</dd>
                  <dt className="text-muted">Allowance</dt>
                  <dd>{summary.max_spend_cents > 0 ? money(summary.max_spend_cents) : "No spending"}</dd>
                  <dt className="text-muted">{summary.expires_at > Date.now() ? "Expires" : "Expired"}</dt>
                  <dd>{stampDate(summary.expires_at)}</dd>
                  <dt className="text-muted">Known here</dt>
                  <dd>{live ? (live.active ? "Yes, and in good standing" : `Yes, ${live.status.toLowerCase()}`) : "No, issued somewhere else"}</dd>
                </dl>
              )}
              {reasons.length > 0 && (
                <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] leading-[19px]">
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-line px-6 py-4">
          <button type="button" onClick={onClose} className="h-10 rounded-[9px] border border-line px-4 text-[14px] font-semibold hover:bg-surface">
            Close
          </button>
          <button
            type="button"
            disabled={checking || !text.trim()}
            onClick={() => void check(text)}
            className="h-10 rounded-[9px] bg-ink px-4 text-[14px] font-semibold text-on-ink hover:bg-ink-2 disabled:opacity-50"
          >
            {checking ? "Checking…" : "Check file"}
          </button>
        </div>
      </div>
    </div>
  );
}
