import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocPageView } from "@/components/docs/DocPageView";
import {
  docPageToMarkdown,
  getDocPage,
  getDocsSearchIndex,
} from "@/lib/docs";

export const metadata: Metadata = {
  title: "Agent Passport Docs — Least-Privilege Passports for AI Agents",
  description:
    "Scoped credentials, runtime policy enforcement, and one-tap revocation for your team and its AI agents.",
};

export default function DocsOverviewPage() {
  const page = getDocPage("");
  if (!page) notFound();

  return (
    <DocPageView
      page={page}
      markdown={docPageToMarkdown(page)}
      searchEntries={getDocsSearchIndex()}
    />
  );
}
