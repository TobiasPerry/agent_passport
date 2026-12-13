import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DocPageView } from "@/components/docs/DocPageView";
import {
  docPageToMarkdown,
  getAllDocSlugs,
  getDocPage,
  getDocsSearchIndex,
} from "@/lib/docs";

interface PageProps {
  params: Promise<{ slug: string[] }>;
}

export function generateStaticParams() {
  return getAllDocSlugs().map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = getDocPage(slug.join("/"));
  if (!page) {
    return { title: "Not Found — Agent Passport Docs" };
  }
  return {
    title: `${page.title} — Agent Passport Docs`,
    description: page.description,
  };
}

export default async function DocsSlugPage({ params }: PageProps) {
  const { slug } = await params;
  const page = getDocPage(slug.join("/"));
  if (!page) notFound();

  return (
    <DocPageView
      page={page}
      markdown={docPageToMarkdown(page)}
      searchEntries={getDocsSearchIndex()}
    />
  );
}
