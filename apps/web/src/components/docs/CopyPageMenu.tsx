"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Copy, FileCode2, X } from "lucide-react";

interface CopyPageMenuProps {
  markdown: string;
  pageTitle: string;
}

export function CopyPageMenu({ markdown, pageTitle }: CopyPageMenuProps) {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const copyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setMenuOpen(false);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <>
      <div ref={menuRef} className="relative inline-flex items-center">
        <div className="inline-flex overflow-hidden rounded-[8px] border border-line bg-canvas shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <button
            type="button"
            onClick={copyMarkdown}
            className="inline-flex h-8 items-center gap-1.5 px-2.5 text-[12.5px] font-medium text-ink transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#16794f]" strokeWidth={2} />
            ) : (
              <Copy className="h-3.5 w-3.5 text-muted" strokeWidth={1.6} />
            )}
            <span>{copied ? "Copied" : "Copy page"}</span>
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="More page copy options"
            aria-expanded={menuOpen}
            className="inline-flex h-8 w-7 items-center justify-center border-l border-line text-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
          >
            <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        </div>

        {menuOpen && (
          <div
            role="menu"
            className="absolute right-0 top-10 z-50 w-52 rounded-[10px] border border-line bg-canvas p-1 shadow-[0_10px_28px_rgba(11,11,12,0.09)]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={copyMarkdown}
              className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[13px] text-ink transition-colors hover:bg-surface"
            >
              <Copy className="h-3.5 w-3.5 text-muted" strokeWidth={1.6} />
              <span>Copy as Markdown</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setShowRaw(true);
              }}
              className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[13px] text-ink transition-colors hover:bg-surface"
            >
              <FileCode2 className="h-3.5 w-3.5 text-muted" strokeWidth={1.6} />
              <span>View as Markdown</span>
            </button>
          </div>
        )}
      </div>

      {showRaw && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${pageTitle} Markdown`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
          onClick={() => setShowRaw(false)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-[12px] border border-line bg-canvas shadow-[0_24px_60px_rgba(11,11,12,0.18)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-line bg-surface/70 px-4 py-3">
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <FileCode2 className="h-4 w-4 text-muted" strokeWidth={1.6} />
                <span>{pageTitle}.md</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyMarkdown}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-line bg-canvas px-2.5 text-[12px] font-medium text-ink hover:bg-surface"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-[#16794f]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-muted" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowRaw(false)}
                  aria-label="Close Markdown preview"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted hover:bg-surface-2 hover:text-ink"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <pre className="overflow-auto p-5 font-mono text-[12.5px] leading-[1.65] text-ink-2">
              {markdown}
            </pre>
          </div>
        </div>
      )}
    </>
  );
}
