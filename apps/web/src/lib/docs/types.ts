export type CodeLang = "bash" | "ts" | "yaml" | "json" | "text";

export interface DocCodeTab {
  id: string;
  label: string;
  filename: string;
  lang: CodeLang;
  code: string;
}

export interface DocHero {
  title: string;
  badge?: string;
  description: string;
  primaryCta: { label: string; href: string };
  secondaryCta: { label: string; href: string };
  tabs: DocCodeTab[];
}

export type DocBlock =
  | {
      type: "notice";
      text: string;
      linkLabel?: string;
      linkHref?: string;
    }
  | {
      type: "paragraph";
      segments: DocInline[];
    }
  | {
      type: "list";
      ordered?: boolean;
      items: DocInline[][];
    }
  | {
      type: "code";
      filename: string;
      lang: CodeLang;
      code: string;
    }
  | {
      type: "diagram";
      title?: string;
      code: string;
    }
  | {
      type: "prompt";
      title: string;
      prompt: string;
    }
  | {
      type: "steps";
      steps: {
        lead: DocInline[];
        code?: {
          filename: string;
          lang: CodeLang;
          code: string;
        };
      }[];
    }
  | {
      type: "table";
      headers: string[];
      rows: DocInline[][][];
    }
  | {
      type: "subhead";
      text: string;
    };

export type DocInline =
  | string
  | { bold: string }
  | { code: string }
  | { link: string; href: string; code?: boolean };

export interface DocSection {
  id: string;
  title: string;
  blocks: DocBlock[];
}

export interface DocPage {
  slug: string; // "" for /docs, "concepts/passports" for /docs/concepts/passports
  title: string;
  description: string;
  hero?: DocHero;
  leadBlocks?: DocBlock[];
  sections: DocSection[];
  prev?: { label: string; href: string };
  next?: { label: string; href: string };
}

export interface NavItem {
  label: string;
  href: string;
  slug: string;
  children?: NavItem[];
}

export const DOCS_NAV: NavItem[] = [
  { label: "Overview", href: "/docs", slug: "" },
  {
    label: "Concepts",
    href: "/docs/concepts",
    slug: "concepts",
    children: [
      { label: "Passports", href: "/docs/concepts/passports", slug: "concepts/passports" },
      { label: "Attenuation", href: "/docs/concepts/attenuation", slug: "concepts/attenuation" },
      { label: "The Chief", href: "/docs/concepts/chief", slug: "concepts/chief" },
      { label: "The Vault", href: "/docs/concepts/vault", slug: "concepts/vault" },
      { label: "Roles & Guardrails", href: "/docs/concepts/roles", slug: "concepts/roles" },
      { label: "Travel Log", href: "/docs/concepts/travel-log", slug: "concepts/travel-log" },
      { label: "Kill Switch", href: "/docs/concepts/kill-switch", slug: "concepts/kill-switch" },
    ],
  },
  { label: "How it works internally", href: "/docs/internals", slug: "internals" },
  {
    label: "Guides",
    href: "/docs/guides",
    slug: "guides",
    children: [
      { label: "Vercel AI SDK", href: "/docs/guides/vercel-ai-sdk", slug: "guides/vercel-ai-sdk" },
      { label: "MCP & OAuth 2.1 CIMD", href: "/docs/guides/mcp-oauth-cimd", slug: "guides/mcp-oauth-cimd" },
      { label: "Policy as Code (.passport)", href: "/docs/guides/policy-as-code", slug: "guides/policy-as-code" },
      { label: "Bring Your Own Postgres", href: "/docs/guides/bring-your-own-postgres", slug: "guides/bring-your-own-postgres" },
    ],
  },
  { label: "Access Control", href: "/docs/access-control", slug: "access-control" },
  { label: "CLI Reference", href: "/docs/cli-reference", slug: "cli-reference" },
  { label: "JS SDK Reference", href: "/docs/sdk", slug: "sdk" },
  { label: "HTTP API Reference", href: "/docs/api-reference", slug: "api-reference" },
];
