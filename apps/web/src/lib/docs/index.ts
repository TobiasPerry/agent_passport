import { OVERVIEW_PAGE } from "./overview";
import { CONCEPT_PAGES } from "./concepts";
import { GUIDE_PAGES } from "./guides";
import { REFERENCE_PAGES } from "./reference";
import { INTERNALS_PAGE } from "./internals";
import type { DocBlock, DocInline, DocPage } from "./types";

export * from "./types";

export const ALL_DOC_PAGES: DocPage[] = [
  OVERVIEW_PAGE,
  ...CONCEPT_PAGES,
  INTERNALS_PAGE,
  ...GUIDE_PAGES,
  ...REFERENCE_PAGES,
];

const PAGE_MAP = new Map<string, DocPage>(
  ALL_DOC_PAGES.map((page) => [page.slug, page])
);

export function getDocPage(slug: string): DocPage | undefined {
  const normalized = slug.replace(/^\/+|\/+$/g, "");
  return PAGE_MAP.get(normalized);
}

export function getAllDocSlugs(): string[][] {
  return ALL_DOC_PAGES.filter((p) => p.slug !== "").map((p) =>
    p.slug.split("/")
  );
}

export interface DocSearchEntry {
  title: string;
  section?: string;
  description: string;
  href: string;
  keywords: string;
}

function inlineToPlain(segments: DocInline[]): string {
  return segments
    .map((seg) => {
      if (typeof seg === "string") return seg;
      if ("bold" in seg) return seg.bold;
      if ("code" in seg && !("link" in seg)) return seg.code;
      if ("link" in seg) return seg.link;
      return "";
    })
    .join("");
}

function inlineToMarkdown(segments: DocInline[]): string {
  return segments
    .map((seg) => {
      if (typeof seg === "string") return seg;
      if ("bold" in seg) return `**${seg.bold}**`;
      if ("link" in seg) {
        return seg.code ? `[\`${seg.link}\`](${seg.href})` : `[${seg.link}](${seg.href})`;
      }
      if ("code" in seg) return `\`${seg.code}\``;
      return "";
    })
    .join("");
}

function blockToMarkdown(block: DocBlock): string {
  switch (block.type) {
    case "notice":
      return `> ${block.text}${block.linkLabel && block.linkHref ? ` [${block.linkLabel}](${block.linkHref})` : ""}`;
    case "paragraph":
      return inlineToMarkdown(block.segments);
    case "subhead":
      return `### ${block.text}`;
    case "list":
      return block.items
        .map((item, idx) => `${block.ordered ? `${idx + 1}.` : "-"} ${inlineToMarkdown(item)}`)
        .join("\n");
    case "code":
      return `\`\`\`${block.lang} filename="${block.filename}"\n${block.code}\n\`\`\``;
    case "diagram":
      return `\`\`\`text\n${block.code}\n\`\`\``;
    case "prompt":
      return `**${block.title}**\n\n\`\`\`text\n${block.prompt}\n\`\`\``;
    case "steps":
      return block.steps
        .map((step, i) => {
          const lead = `${i + 1}. ${inlineToMarkdown(step.lead)}`;
          if (!step.code) return lead;
          return `${lead}\n\n\`\`\`${step.code.lang} filename="${step.code.filename}"\n${step.code.code}\n\`\`\``;
        })
        .join("\n\n");
    case "table": {
      const header = `| ${block.headers.join(" | ")} |`;
      const sep = `| ${block.headers.map(() => "---").join(" | ")} |`;
      const rows = block.rows.map(
        (r) => `| ${r.map((cell) => inlineToMarkdown(cell)).join(" | ")} |`
      );
      return [header, sep, ...rows].join("\n");
    }
  }
}

export function docPageToMarkdown(page: DocPage): string {
  const parts: string[] = [
    `# ${page.hero ? page.hero.title : page.title}`,
    "",
    page.description,
  ];

  if (page.hero) {
    for (const tab of page.hero.tabs) {
      parts.push(
        "",
        `#### ${tab.label}`,
        "",
        `\`\`\`${tab.lang} filename="${tab.filename}"\n${tab.code}\n\`\`\``
      );
    }
  }

  for (const block of page.leadBlocks ?? []) {
    parts.push("", blockToMarkdown(block));
  }

  for (const section of page.sections) {
    parts.push("", `## ${section.title}`);
    for (const block of section.blocks) {
      parts.push("", blockToMarkdown(block));
    }
  }

  return parts.join("\n").trim() + "\n";
}

export function getDocsSearchIndex(): DocSearchEntry[] {
  const entries: DocSearchEntry[] = [];
  for (const page of ALL_DOC_PAGES) {
    const baseHref = page.slug ? `/docs/${page.slug}` : "/docs";
    entries.push({
      title: page.title,
      description: page.description,
      href: baseHref,
      keywords: `${page.title} ${page.description} ${page.slug}`.toLowerCase(),
    });
    for (const section of page.sections) {
      const text = section.blocks
        .map((b) =>
          b.type === "paragraph"
            ? inlineToPlain(b.segments)
            : b.type === "subhead"
              ? b.text
              : ""
        )
        .join(" ")
        .slice(0, 140);
      entries.push({
        title: section.title,
        section: page.title,
        description: text || page.description,
        href: `${baseHref}#${section.id}`,
        keywords: `${page.title} ${section.title} ${text}`.toLowerCase(),
      });
    }
  }
  return entries;
}
