"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy, FileCode2, Terminal } from "lucide-react";
import type { CodeLang } from "@/lib/docs/types";

const TS_KEYWORDS = new Set([
  "import",
  "from",
  "export",
  "const",
  "let",
  "var",
  "await",
  "async",
  "function",
  "return",
  "interface",
  "type",
  "new",
  "if",
  "else",
  "true",
  "false",
  "null",
  "undefined",
]);

const BASH_CMDS = new Set([
  "npm",
  "npx",
  "node",
  "curl",
  "cp",
  "open",
  "jq",
  "git",
]);

function highlightLine(line: string, lang: CodeLang, lineKey: number): ReactNode {
  if (lang === "text") return line;

  if (lang === "bash") {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("#")) {
      return <span className="text-[#6b7280]">{line}</span>;
    }
    const tokens = line.split(/(".*?"|'.*?'|\s+)/g);
    let seenCmd = false;
    return tokens.map((tok, i) => {
      if (!tok) return null;
      if (/^\s+$/.test(tok)) return tok;
      if ((tok.startsWith('"') && tok.endsWith('"')) || (tok.startsWith("'") && tok.endsWith("'"))) {
        return (
          <span key={`${lineKey}-${i}`} className="text-[#16794f]">
            {tok}
          </span>
        );
      }
      if (/^[A-Z0-9_]+=/.test(tok)) {
        const eq = tok.indexOf("=");
        return (
          <span key={`${lineKey}-${i}`}>
            <span className="text-[#0f4c81]">{tok.slice(0, eq)}</span>
            <span className="text-muted">=</span>
            <span className="text-[#16794f]">{tok.slice(eq + 1)}</span>
          </span>
        );
      }
      if (!seenCmd && BASH_CMDS.has(tok)) {
        seenCmd = true;
        return (
          <span key={`${lineKey}-${i}`} className="text-[#be185d]">
            {tok}
          </span>
        );
      }
      if (tok.startsWith("-")) {
        return (
          <span key={`${lineKey}-${i}`} className="text-[#0f4c81]">
            {tok}
          </span>
        );
      }
      seenCmd = true;
      return (
        <span key={`${lineKey}-${i}`} className="text-ink">
          {tok}
        </span>
      );
    });
  }

  if (lang === "yaml") {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("#")) {
      return <span className="text-[#6b7280]">{line}</span>;
    }
    const match = /^(\s*)([a-zA-Z0-9_.-]+)(:)(\s*)(.*)$/.exec(line);
    if (match) {
      const [, indent, key, colon, space, rest] = match;
      return (
        <>
          {indent}
          <span className="text-[#0f4c81]">{key}</span>
          <span className="text-muted">{colon}</span>
          {space}
          <span className="text-[#16794f]">{rest}</span>
        </>
      );
    }
    return line;
  }

  if (lang === "json") {
    const regex = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|\b(\d+)\b/g;
    const nodes: ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(line)) !== null) {
      if (m.index > last) nodes.push(line.slice(last, m.index));
      if (m[1] && m[2]) {
        nodes.push(
          <span key={`${lineKey}-${m.index}`} className="text-[#0f4c81]">
            {m[1]}
          </span>
        );
        nodes.push(m[2]);
      } else if (m[1]) {
        nodes.push(
          <span key={`${lineKey}-${m.index}`} className="text-[#16794f]">
            {m[1]}
          </span>
        );
      } else if (m[3] || m[4]) {
        nodes.push(
          <span key={`${lineKey}-${m.index}`} className="text-[#6d28d9]">
            {m[0]}
          </span>
        );
      }
      last = regex.lastIndex;
    }
    if (last < line.length) nodes.push(line.slice(last));
    return nodes;
  }

  // TypeScript / JavaScript
  const commentIdx = (() => {
    let inStr: string | null = null;
    for (let i = 0; i < line.length - 1; i++) {
      const ch = line[i];
      if (inStr) {
        if (ch === "\\" && i + 1 < line.length) {
          i++;
        } else if (ch === inStr) {
          inStr = null;
        }
      } else if (ch === '"' || ch === "'" || ch === "`") {
        inStr = ch;
      } else if (ch === "/" && line[i + 1] === "/") {
        return i;
      }
    }
    return -1;
  })();

  const codePart = commentIdx >= 0 ? line.slice(0, commentIdx) : line;
  const commentPart = commentIdx >= 0 ? line.slice(commentIdx) : "";

  const regex =
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b[A-Za-z_][A-Za-z0-9_]*\b|\b\d+(?:_\d+)*\b)/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(codePart)) !== null) {
    if (m.index > last) nodes.push(codePart.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith("`")) {
      nodes.push(
        <span key={`${lineKey}-${m.index}`} className="text-[#16794f]">
          {tok}
        </span>
      );
    } else if (TS_KEYWORDS.has(tok)) {
      nodes.push(
        <span key={`${lineKey}-${m.index}`} className="text-[#be185d]">
          {tok}
        </span>
      );
    } else if (/^\d/.test(tok)) {
      nodes.push(
        <span key={`${lineKey}-${m.index}`} className="text-[#6d28d9]">
          {tok}
        </span>
      );
    } else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) {
      nodes.push(
        <span key={`${lineKey}-${m.index}`} className="text-[#0f4c81]">
          {tok}
        </span>
      );
    } else if (codePart[regex.lastIndex] === "(") {
      nodes.push(
        <span key={`${lineKey}-${m.index}`} className="text-[#6d28d9]">
          {tok}
        </span>
      );
    } else {
      nodes.push(tok);
    }
    last = regex.lastIndex;
  }
  if (last < codePart.length) nodes.push(codePart.slice(last));
  if (commentPart) {
    nodes.push(
      <span key={`${lineKey}-cmt`} className="text-[#6b7280]">
        {commentPart}
      </span>
    );
  }
  return nodes;
}

interface CodeBlockProps {
  filename: string;
  lang: CodeLang;
  code: string;
  compact?: boolean;
}

export function CodeBlock({ filename, lang, code, compact = false }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
  };

  const isTerminal = filename === "terminal" || lang === "bash";
  const lines = code.split("\n");

  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-canvas">
      <div className="flex h-10 items-center justify-between border-b border-line bg-surface/60 px-3.5">
        <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-medium text-muted">
          {isTerminal ? (
            <Terminal className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.7} />
          ) : (
            <FileCode2 className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={1.7} />
          )}
          <span className="truncate font-mono text-[12px]">{filename}</span>
        </div>
        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${filename} code`}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-[#16794f]" strokeWidth={2} />
          ) : (
            <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
          )}
        </button>
      </div>
      <pre
        className={`overflow-x-auto bg-canvas font-mono text-[12.5px] leading-[1.68] text-ink ${
          compact ? "px-4 py-3.5" : "px-4 py-4"
        }`}
      >
        <code>
          {lines.map((line, idx) => (
            <span key={idx} className="block min-h-[1.68em]">
              {highlightLine(line, lang, idx)}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}
