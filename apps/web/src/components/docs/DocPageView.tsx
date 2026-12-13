"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  Frown,
  Laugh,
  Link2,
  Meh,
  Smile,
} from "lucide-react";
import type { DocBlock, DocInline, DocPage } from "@/lib/docs/types";
import type { DocSearchEntry } from "@/lib/docs";
import { AgentPromptCard } from "./AgentPromptCard";
import { CodeBlock } from "./CodeBlock";
import { CopyPageMenu } from "./CopyPageMenu";
import { DocsShell } from "./DocsShell";
import { HeroCodeTabs } from "./HeroCodeTabs";

function renderInlines(segments: DocInline[]): ReactNode {
  return segments.map((seg, idx) => {
    if (typeof seg === "string") return <span key={idx}>{seg}</span>;
    if ("bold" in seg) {
      return (
        <strong key={idx} className="font-semibold text-ink">
          {seg.bold}
        </strong>
      );
    }
    if ("link" in seg) {
      const inner = seg.code ? (
        <code className="rounded-[5px] border border-line bg-surface px-1.5 py-[1px] font-mono text-[13px] text-ink">
          {seg.link}
        </code>
      ) : (
        seg.link
      );
      return (
        <Link
          key={idx}
          href={seg.href}
          className="font-medium text-ink underline decoration-line-strong underline-offset-[4px] transition-colors hover:decoration-ink"
        >
          {inner}
        </Link>
      );
    }
    if ("code" in seg) {
      return (
        <code
          key={idx}
          className="rounded-[5px] border border-line bg-surface px-1.5 py-[1px] font-mono text-[13px] text-ink"
        >
          {seg.code}
        </code>
      );
    }
    return null;
  });
}

function renderBlock(block: DocBlock, key: number): ReactNode {
  switch (block.type) {
    case "notice":
      return (
        <div
          key={key}
          className="flex items-start gap-2.5 rounded-[10px] border border-line bg-canvas px-4 py-3 text-[13.5px] leading-[1.55] text-ink-2"
        >
          <Flag className="mt-[3px] h-4 w-4 shrink-0 text-muted" strokeWidth={1.6} />
          <span className="min-w-0 flex-1">
            {block.text}
            {block.linkLabel && block.linkHref && (
              <>
                {" "}
                <Link
                  href={block.linkHref}
                  className="font-medium text-ink underline decoration-line-strong underline-offset-[4px] hover:decoration-ink"
                >
                  {block.linkLabel}
                </Link>
              </>
            )}
          </span>
        </div>
      );

    case "paragraph":
      return (
        <p
          key={key}
          className="max-w-[70ch] text-[15px] leading-[1.7] text-ink-2"
        >
          {renderInlines(block.segments)}
        </p>
      );

    case "subhead":
      return (
        <h3
          key={key}
          className="pt-3 font-mono text-[14.5px] font-semibold tracking-[-0.01em] text-ink"
        >
          {block.text}
        </h3>
      );

    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          key={key}
          className={`max-w-[70ch] space-y-2.5 pl-5 text-[15px] leading-[1.68] text-ink-2 ${
            block.ordered ? "list-decimal" : "list-disc marker:text-faint"
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-1">
              {renderInlines(item)}
            </li>
          ))}
        </Tag>
      );
    }

    case "code":
      return (
        <div key={key}>
          <CodeBlock
            filename={block.filename}
            lang={block.lang}
            code={block.code}
          />
        </div>
      );

    case "diagram":
      return (
        <div
          key={key}
          className="overflow-x-auto rounded-[10px] border border-line bg-surface/55 px-5 py-4"
        >
          <pre className="font-mono text-[12.5px] leading-[1.7] text-ink">
            <code>{block.code}</code>
          </pre>
        </div>
      );

    case "prompt":
      return (
        <div key={key}>
          <AgentPromptCard title={block.title} prompt={block.prompt} />
        </div>
      );

    case "steps":
      return (
        <ol key={key} className="space-y-6">
          {block.steps.map((step, i) => (
            <li key={i} className="space-y-3">
              <div className="flex max-w-[70ch] items-baseline gap-2.5 text-[15px] leading-[1.68] text-ink-2">
                <span className="shrink-0 font-mono text-[13.5px] font-medium tabular-nums text-muted">
                  {i + 1}.
                </span>
                <div>{renderInlines(step.lead)}</div>
              </div>
              {step.code && (
                <div className="pl-5">
                  <CodeBlock
                    filename={step.code.filename}
                    lang={step.code.lang}
                    code={step.code.code}
                    compact
                  />
                </div>
              )}
            </li>
          ))}
        </ol>
      );

    case "table":
      return (
        <div
          key={key}
          className="overflow-x-auto rounded-[10px] border border-line bg-canvas"
        >
          <table className="w-full border-collapse text-left text-[13.5px] tabular-nums">
            <thead>
              <tr className="border-b border-line bg-surface/70">
                {block.headers.map((header, i) => (
                  <th
                    key={i}
                    className="px-4 py-2.5 text-[12.5px] font-semibold text-ink"
                  >
                    {header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {block.rows.map((row, rIdx) => (
                <tr key={rIdx} className="align-top">
                  {row.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-4 py-3 leading-[1.6] text-ink-2"
                    >
                      {renderInlines(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

function HelpfulWidget() {
  const [selected, setSelected] = useState<string | null>(null);

  const options = [
    { id: "love", label: "Very helpful", icon: Laugh },
    { id: "good", label: "Helpful", icon: Smile },
    { id: "ok", label: "Somewhat helpful", icon: Meh },
    { id: "bad", label: "Not helpful", icon: Frown },
  ];

  return (
    <div className="mt-10 flex justify-center">
      <div className="inline-flex items-center gap-3 rounded-full border border-line bg-canvas px-4 py-2 text-[13px] text-muted">
        {selected ? (
          <span className="text-ink">Thanks for your feedback.</span>
        ) : (
          <>
            <span>Was this helpful?</span>
            <div className="flex items-center gap-1">
              {options.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelected(id)}
                  aria-label={label}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  <Icon className="h-4 w-4" strokeWidth={1.6} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

interface DocPageViewProps {
  page: DocPage;
  markdown: string;
  searchEntries: DocSearchEntry[];
}

export function DocPageView({
  page,
  markdown,
  searchEntries,
}: DocPageViewProps) {
  const toc = page.sections.map((s) => ({ id: s.id, title: s.title }));

  return (
    <DocsShell toc={toc} searchEntries={searchEntries}>
      {/* Top-right Copy page split control */}
      <div className="mb-4 flex justify-end">
        <CopyPageMenu markdown={markdown} pageTitle={page.title} />
      </div>

      {/* Overview Split Hero OR Standard Subpage Header */}
      {page.hero ? (
        <section className="grid items-start gap-8 lg:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] lg:gap-10">
          <div className="pt-1">
            <h1 className="text-[38px] font-bold leading-[1.06] tracking-[-0.038em] text-ink sm:text-[44px] [text-wrap:balance]">
              {page.hero.title}
              {page.hero.badge && (
                <span className="ml-2.5 inline-flex align-middle rounded-full bg-[#e8f1ff] px-2.5 py-0.5 text-[12px] font-medium tracking-normal text-[#175cd3]">
                  {page.hero.badge}
                </span>
              )}
            </h1>
            <p className="mt-5 max-w-[36ch] text-[16px] leading-[1.6] text-muted">
              {page.hero.description}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <Link
                href={page.hero.primaryCta.href}
                className="inline-flex h-10 items-center rounded-[8px] bg-ink px-4 text-[13.5px] font-medium text-on-ink transition-colors hover:bg-ink-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                {page.hero.primaryCta.label}
              </Link>
              <Link
                href={page.hero.secondaryCta.href}
                className="inline-flex h-10 items-center rounded-[8px] border border-line bg-canvas px-4 text-[13.5px] font-medium text-ink transition-colors hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                {page.hero.secondaryCta.label}
              </Link>
            </div>
          </div>

          <HeroCodeTabs tabs={page.hero.tabs} />
        </section>
      ) : (
        <header className="border-b border-line pb-7">
          <h1 className="text-[32px] font-bold leading-[1.12] tracking-[-0.032em] text-ink sm:text-[36px] [text-wrap:balance]">
            {page.title}
          </h1>
          <p className="mt-3 max-w-[66ch] text-[16px] leading-[1.62] text-muted">
            {page.description}
          </p>
        </header>
      )}

      {/* Lead blocks (e.g., notice + intro prose on Overview) */}
      {page.leadBlocks && page.leadBlocks.length > 0 && (
        <div className="mt-10 space-y-5">
          {page.leadBlocks.map((block, idx) => renderBlock(block, idx))}
        </div>
      )}

      {/* Content Sections */}
      <div className="mt-12 space-y-14">
        {page.sections.map((section) => (
          <section
            key={section.id}
            id={section.id}
            className="scroll-mt-20 space-y-4"
          >
            <h2 className="group flex items-center gap-2 text-[23px] font-semibold leading-[1.25] tracking-[-0.025em] text-ink">
              <a
                href={`#${section.id}`}
                className="inline-flex items-center gap-2 hover:text-ink"
              >
                <span>{section.title}</span>
                <Link2
                  className="h-4 w-4 text-faint opacity-0 transition-opacity group-hover:opacity-100"
                  strokeWidth={1.7}
                  aria-hidden="true"
                />
              </a>
            </h2>
            <div className="space-y-4">
              {section.blocks.map((block, idx) => renderBlock(block, idx))}
            </div>
          </section>
        ))}
      </div>

      {/* Previous / Next Footer Pagination */}
      {(page.prev || page.next) && (
        <nav
          aria-label="Pagination"
          className="mt-16 flex items-center justify-between gap-4 border-t border-line pt-7"
        >
          {page.prev ? (
            <Link
              href={page.prev.href}
              className="group flex flex-col items-start gap-1 text-left"
            >
              <span className="text-[12px] text-muted">Previous</span>
              <span className="inline-flex items-center gap-1 text-[14.5px] font-medium text-ink group-hover:underline group-hover:underline-offset-4">
                <ChevronLeft className="h-4 w-4 text-muted" strokeWidth={1.7} />
                {page.prev.label}
              </span>
            </Link>
          ) : (
            <span />
          )}

          {page.next ? (
            <Link
              href={page.next.href}
              className="group flex flex-col items-end gap-1 text-right"
            >
              <span className="text-[12px] text-muted">Next</span>
              <span className="inline-flex items-center gap-1 text-[14.5px] font-medium text-ink group-hover:underline group-hover:underline-offset-4">
                {page.next.label}
                <ChevronRight className="h-4 w-4 text-muted" strokeWidth={1.7} />
              </span>
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}

      <HelpfulWidget />
    </DocsShell>
  );
}
