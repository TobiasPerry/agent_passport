"use client";

import { useState } from "react";
import type { DocCodeTab } from "@/lib/docs/types";
import { CodeBlock } from "./CodeBlock";

export function HeroCodeTabs({ tabs }: { tabs: DocCodeTab[] }) {
  const [activeId, setActiveId] = useState(tabs[0]?.id ?? "");
  const activeTab = tabs.find((t) => t.id === activeId) ?? tabs[0];

  if (!activeTab) return null;

  return (
    <div className="min-w-0">
      <div
        role="tablist"
        aria-label="Quick code examples"
        className="mb-3 flex items-center gap-5 border-b border-line"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveId(tab.id)}
              className={`-mb-px border-b-2 pb-2.5 text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink ${
                isActive
                  ? "border-ink font-medium text-ink"
                  : "border-transparent font-normal text-muted hover:text-ink"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <CodeBlock
        filename={activeTab.filename}
        lang={activeTab.lang}
        code={activeTab.code}
        compact
      />
    </div>
  );
}
