"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownLeft, FileText, Hash, Search, X } from "lucide-react";
import type { DocSearchEntry } from "@/lib/docs";

interface DocsSearchModalProps {
  open: boolean;
  onClose: () => void;
  entries: DocSearchEntry[];
}

export function DocsSearchModal({ open, onClose, entries }: DocsSearchModalProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.filter((e) => !e.section).slice(0, 10);
    const parts = q.split(/\s+/).filter(Boolean);
    return entries
      .filter((entry) => parts.every((p) => entry.keywords.includes(p)))
      .slice(0, 12);
  }, [entries, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (results.length ? (i + 1) % results.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) =>
          results.length ? (i - 1 + results.length) % results.length : 0
        );
      } else if (e.key === "Enter" && results[selectedIndex]) {
        e.preventDefault();
        const target = results[selectedIndex].href;
        onClose();
        router.push(target);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, results, selectedIndex, router]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search documentation"
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink/35 px-4 pt-[12vh] backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[560px] overflow-hidden rounded-[12px] border border-line bg-canvas shadow-[0_24px_60px_rgba(11,11,12,0.18)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.7} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Agent Passport docs..."
            className="w-full bg-transparent text-[14px] text-ink placeholder:text-faint focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-muted hover:bg-surface hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-[54vh] overflow-y-auto p-1.5">
          {results.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13.5px] text-muted">
              No documentation matches{" "}
              <span className="font-medium text-ink">“{query}”</span>.
            </div>
          ) : (
            <ul role="listbox" className="flex flex-col gap-0.5">
              {results.map((entry, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <li key={`${entry.href}-${idx}`} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => {
                        onClose();
                        router.push(entry.href);
                      }}
                      className={`flex w-full items-start gap-2.5 rounded-[8px] px-3 py-2.5 text-left transition-colors ${
                        isSelected ? "bg-surface text-ink" : "text-ink-2 hover:bg-surface/60"
                      }`}
                    >
                      {entry.section ? (
                        <Hash className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.7} />
                      ) : (
                        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.7} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[13.5px] font-medium text-ink">
                          <span className="truncate">{entry.title}</span>
                          {entry.section && (
                            <span className="shrink-0 text-[12px] font-normal text-muted">
                              in {entry.section}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[12.5px] text-muted">
                          {entry.description}
                        </p>
                      </div>
                      {isSelected && (
                        <CornerDownLeft className="mt-1 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.6} />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-surface/50 px-3.5 py-2 text-[11.5px] text-muted">
          <div className="flex items-center gap-3">
            <span>↑↓ to navigate</span>
            <span>↵ to open</span>
            <span>esc to close</span>
          </div>
          <span className="font-mono">{results.length} results</span>
        </div>
      </div>
    </div>
  );
}
