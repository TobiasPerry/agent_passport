"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
import { useState } from "react";
import { X } from "lucide-react";
import { RULE_SUGGESTIONS, useHouseRules } from "@/lib/houseRules";

interface HouseRulesEditorProps {
  agentId: string;
  /** "compact" for the connect guide, "full" for the agent's passport page. */
  variant?: "compact" | "full";
}

export function HouseRulesEditor({ agentId, variant = "compact" }: HouseRulesEditorProps) {
  const { rules, addRule, removeRule } = useHouseRules(agentId);
  const [draft, setDraft] = useState("");
  const unusedSuggestions = RULE_SUGGESTIONS.filter(
    (s) => !rules.some((r) => r.text.toLowerCase() === s.toLowerCase())
  ).slice(0, 3);

  const submit = () => {
    addRule(draft);
    setDraft("");
  };

  return (
    <div className="flex flex-col gap-3">
      <ol className="overflow-hidden rounded-[12px] border border-line">
        {rules.map((rule, i) => (
          <li
            key={rule.id}
            className={`group flex items-center gap-3 border-b border-line px-3.5 ${
              variant === "full" ? "py-4" : "py-3"
            }`}
          >
            <span className="w-5 shrink-0 font-mono text-[12px] text-muted">
              {String(i + 1).padStart(2, "0")}
            </span>
            <span
              className={`flex-1 text-ink ${
                variant === "full" ? "text-[16px] font-semibold tracking-[-0.01em]" : "text-[14px]"
              }`}
            >
              {rule.text}
            </span>
            <button
              type="button"
              onClick={() => removeRule(rule.id)}
              aria-label={`Remove rule: ${rule.text}`}
              className="rounded-[6px] p-1 text-faint hover:bg-surface hover:text-ink"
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
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            placeholder='Add a rule, e.g. "Only spend on groceries"'
            aria-label="New house rule"
            className="flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-faint"
          />
          <button
            type="button"
            onClick={submit}
            disabled={!draft.trim()}
            className="text-[12px] font-semibold text-muted enabled:hover:text-ink disabled:opacity-50"
          >
            Enter ↵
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
              onClick={() => addRule(s)}
              className="rounded-full border border-line px-2.5 py-1 text-[13px] font-medium text-ink hover:bg-surface"
            >
              + {s}
            </button>
          ))}
        </div>
      )}

      <p className="text-[12px] leading-[18px] text-faint">
        Preview: rules are saved in this browser. The Chief doesn&apos;t read them yet.
      </p>
    </div>
  );
}
