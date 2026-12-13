"use client";

import { useState } from "react";
import { Check, ChevronDown, Copy, FileText } from "lucide-react";

interface AgentPromptCardProps {
  title: string;
  prompt: string;
}

export function AgentPromptCard({ title, prompt }: AgentPromptCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-canvas">
      <div className="flex h-10 items-center justify-between border-b border-line bg-surface/60 px-3.5">
        <div className="flex items-center gap-2 text-[12.5px] font-medium text-muted">
          <FileText className="h-3.5 w-3.5 text-muted" strokeWidth={1.7} />
          <span>{title}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy agent prompt"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#16794f]" strokeWidth={2} />
            ) : (
              <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
            )}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? "Collapse prompt" : "Expand prompt"}
            aria-expanded={expanded}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform duration-200 ${
                expanded ? "rotate-180" : ""
              }`}
              strokeWidth={1.8}
            />
          </button>
        </div>
      </div>

      <div className="relative px-4 py-3.5">
        <p
          className={`text-[13.5px] leading-[1.65] text-ink-2 ${
            expanded ? "" : "line-clamp-3"
          }`}
        >
          {prompt}
        </p>
        {!expanded && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-canvas via-canvas/80 to-transparent"
          />
        )}
      </div>

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-center border-t border-line bg-canvas py-2 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface/70 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
      >
        {expanded ? "Show less" : "Show more"}
      </button>
    </div>
  );
}
