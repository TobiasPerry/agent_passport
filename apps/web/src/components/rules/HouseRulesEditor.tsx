"use client";

import { useState } from "react";
import { ShieldCheck, X } from "lucide-react";
import { RULE_SUGGESTIONS } from "@/lib/houseRules";

interface HouseRulesEditorProps {
  agentId: string;
  rules: string[];
  saving?: boolean;
  onSaveRules: (agentId: string, rules: string[]) => Promise<void>;
  /** "compact" for the connect guide, "full" for the agent's passport page. */
  variant?: "compact" | "full";
}

export function HouseRulesEditor({
  agentId,
  rules,
  saving = false,
  onSaveRules,
  variant = "compact",
}: HouseRulesEditorProps) {
  const [draft, setDraft] = useState("");
  const unusedSuggestions = RULE_SUGGESTIONS.filter(
    (s) => !rules.some((r) => r.toLowerCase() === s.toLowerCase())
  ).slice(0, 3);

  const addRule = async (text: string) => {
    const clean = text.trim().replace(/\s+/g, " ");
    if (!clean) return;
    if (rules.some((r) => r.toLowerCase() === clean.toLowerCase())) return;
    await onSaveRules(agentId, [...rules, clean]);
  };

  const removeRule = async (index: number) => {
    await onSaveRules(
      agentId,
      rules.filter((_, idx) => idx !== index)
    );
  };

  const submit = async () => {
    const text = draft;
    setDraft("");
    await addRule(text);
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className="overflow-hidden rounded-[12px] border border-line">
        {rules.map((rule, i) => (
          <li
            key={`${rule}-${i}`}
            className={`group flex items-center gap-3 border-b border-line px-3.5 ${
              variant === "full" ? "py-4" : "py-3"
            }`}
          >
            <span className="w-5 shrink-0 font-mono text-[12px] text-muted">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span
              className={`flex-1 text-ink ${
                variant === "full"
                  ? "text-[16px] font-semibold tracking-[-0.01em]"
                  : "text-[14px]"
              }`}
            >
              {rule}
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={() => removeRule(i)}
              aria-label={`Remove rule: ${rule}`}
              className="rounded-[6px] p-1 text-faint hover:bg-surface hover:text-ink disabled:opacity-40"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
        <li className="flex items-center gap-3 bg-surface px-3.5 py-3">
          <span className="w-5 shrink-0 font-mono text-[12px] text-muted">
            {String(rules.length + 1).padStart(2, "0")}
          </span>
          <input
            value={draft}
            disabled={saving}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder='Add a rule, e.g. "No single purchase over $50"'
            aria-label="New house rule"
            className="flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint"
          />
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving || !draft.trim()}
            className="text-[12px] font-semibold text-muted enabled:hover:text-ink disabled:opacity-50"
          >
            {saving ? "Saving…" : "Enter ↵"}
          </button>
        </li>
      </ol>

      {unusedSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] text-muted">Try</span>
          {unusedSuggestions.map((s) => (
            <button
              key={s}
              type="button"
              disabled={saving}
              onClick={() => void addRule(s)}
              className="rounded-full border border-line px-2.5 py-1 text-[13px] font-medium text-ink hover:bg-surface disabled:opacity-50"
            >
              + {s}
            </button>
          ))}
        </div>
      )}

      <p className="flex items-center gap-1.5 text-[12px] leading-[18px] text-muted">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-ink" />
        <span>
          Signed into every passport issued for this agent, checked by border control, and carried into every sub-passport.
        </span>
      </p>
    </div>
  );
}
