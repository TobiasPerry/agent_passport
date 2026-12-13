"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  ChevronLeft,
  Globe,
  Menu,
  Search,
  X,
} from "lucide-react";
import { DOCS_NAV, type NavItem } from "@/lib/docs/types";
import type { DocSearchEntry } from "@/lib/docs";
import { DocsSearchModal } from "./DocsSearchModal";

interface TocItem {
  id: string;
  title: string;
}

interface DocsShellProps {
  children: ReactNode;
  toc: TocItem[];
  searchEntries: DocSearchEntry[];
}

function SidebarTree({
  items,
  pathname,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  onNavigate?: () => void;
}) {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    concepts: true,
    guides: true,
  });

  const toggleGroup = (slug: string) => {
    setOpenGroups((prev) => ({ ...prev, [slug]: !prev[slug] }));
  };

  return (
    <nav aria-label="Documentation navigation" className="flex flex-col gap-0.5">
      {items.map((item) => {
        const isExact = pathname === item.href;
        const hasChildren = Boolean(item.children && item.children.length > 0);
        const isGroupOpen = openGroups[item.slug] ?? true;

        if (!hasChildren) {
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={isExact ? "page" : undefined}
              className={`flex items-center rounded-[7px] px-2.5 py-[7px] text-[13.5px] transition-colors ${
                isExact
                  ? "bg-surface-2/85 font-medium text-ink"
                  : "font-medium text-ink-2 hover:bg-surface hover:text-ink"
              }`}
            >
              {item.label}
            </Link>
          );
        }

        return (
          <div key={item.href} className="mt-1.5 flex flex-col">
            <div
              className={`flex items-center justify-between rounded-[7px] transition-colors ${
                isExact
                  ? "bg-surface-2/85 text-ink"
                  : "text-ink-2 hover:bg-surface hover:text-ink"
              }`}
            >
              <Link
                href={item.href}
                onClick={onNavigate}
                aria-current={isExact ? "page" : undefined}
                className="flex-1 px-2.5 py-[7px] text-[13.5px] font-medium"
              >
                {item.label}
              </Link>
              <button
                type="button"
                onClick={() => toggleGroup(item.slug)}
                aria-label={`Toggle ${item.label}`}
                aria-expanded={isGroupOpen}
                className="mr-1 inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-muted hover:text-ink"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    isGroupOpen ? "" : "-rotate-90"
                  }`}
                  strokeWidth={1.7}
                />
              </button>
            </div>
            {isGroupOpen && item.children && (
              <div className="mt-0.5 flex flex-col gap-0.5 pl-3">
                {item.children.map((child) => {
                  const childActive = pathname === child.href;
                  return (
                    <Link
                      key={child.href}
                      href={child.href}
                      onClick={onNavigate}
                      aria-current={childActive ? "page" : undefined}
                      className={`rounded-[7px] px-2.5 py-[6.5px] text-[13.5px] transition-colors ${
                        childActive
                          ? "bg-surface-2/85 font-medium text-ink"
                          : "font-normal text-muted hover:bg-surface hover:text-ink"
                      }`}
                    >
                      {child.label}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}

export function DocsShell({ children, toc, searchEntries }: DocsShellProps) {
  const pathname = usePathname();
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeId, setActiveId] = useState<string>(toc[0]?.id ?? "");

  // Cmd+K / Ctrl+K shortcut for Docs Search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Scroll-spy for right-hand "On this page" TOC
  useEffect(() => {
    setActiveId(toc[0]?.id ?? "");
    if (!toc.length) return;

    const elements = toc
      .map((item) => document.getElementById(item.id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!elements.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        }
      },
      { rootMargin: "-76px 0px -68% 0px", threshold: 0 }
    );

    for (const el of elements) observer.observe(el);
    return () => observer.disconnect();
  }, [toc, pathname]);

  const topLinks = [
    { label: "Concepts", href: "/docs/concepts", match: "/docs/concepts" },
    { label: "Guides", href: "/docs/guides", match: "/docs/guides" },
    { label: "SDK", href: "/docs/sdk", match: "/docs/sdk" },
    { label: "API", href: "/docs/api-reference", match: "/docs/api-reference" },
  ];

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Top sticky header */}
      <header className="sticky top-0 z-40 h-14 border-b border-line bg-canvas/95 backdrop-blur">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] text-muted hover:bg-surface hover:text-ink lg:hidden"
              >
                {mobileMenuOpen ? (
                  <X className="h-4 w-4" strokeWidth={1.7} />
                ) : (
                  <Menu className="h-4 w-4" strokeWidth={1.7} />
                )}
              </button>

              <Link
                href="/"
                className="flex items-center gap-2 text-ink transition-opacity hover:opacity-80"
                aria-label="Agent Passport Home"
              >
                <span className="flex h-[24px] w-[20px] items-center justify-center rounded-[4px] bg-ink">
                  <Globe className="h-3.5 w-3.5 text-on-ink" strokeWidth={1.5} />
                </span>
              </Link>
              <span className="text-[18px] font-light text-line-strong select-none">
                /
              </span>
              <Link
                href="/docs"
                className="text-[15px] font-semibold tracking-[-0.015em] text-ink"
              >
                Docs
              </Link>
            </div>

            <nav aria-label="Primary documentation sections" className="hidden items-center gap-5 md:flex">
              {topLinks.map((link) => {
                const active = pathname.startsWith(link.match);
                return (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={`text-[13.5px] transition-colors ${
                      active
                        ? "font-medium text-ink"
                        : "font-normal text-muted hover:text-ink"
                    }`}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search documentation"
              className="inline-flex h-8 items-center gap-2 rounded-[7px] border border-line bg-canvas px-2.5 text-[13px] text-muted transition-colors hover:bg-surface hover:text-ink lg:hidden"
            >
              <Search className="h-3.5 w-3.5" strokeWidth={1.7} />
              <span className="hidden sm:inline">Search</span>
            </button>
            <Link
              href="/"
              className="hidden h-8 items-center rounded-[7px] border border-line bg-canvas px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface sm:inline-flex"
            >
              Mission Control
            </Link>
            <Link
              href="/docs#get-started"
              className="inline-flex h-8 items-center rounded-[7px] bg-ink px-3 text-[13px] font-medium text-on-ink transition-colors hover:bg-ink-2"
            >
              Get Started
            </Link>
          </div>
        </div>
      </header>

      {/* Mobile navigation drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 top-14 z-30 bg-ink/30 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        >
          <aside
            className="h-full w-[280px] overflow-y-auto border-r border-line bg-canvas px-4 py-4"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setSearchOpen(true);
              }}
              className="mb-4 flex h-9 w-full items-center justify-between rounded-[8px] border border-line bg-canvas px-2.5 text-[13px] text-muted hover:border-line-strong"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5" strokeWidth={1.7} />
                Search Docs
              </span>
              <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
                ⌘ K
              </kbd>
            </button>

            <Link
              href="/docs"
              onClick={() => setMobileMenuOpen(false)}
              className="mb-3 flex items-center gap-2 border-b border-line pb-3 text-[13.5px] font-medium text-ink"
            >
              <ChevronLeft className="h-3.5 w-3.5 text-muted" strokeWidth={1.8} />
              <span>Agent Passport</span>
            </Link>

            <SidebarTree
              items={DOCS_NAV}
              pathname={pathname}
              onNavigate={() => setMobileMenuOpen(false)}
            />
          </aside>
        </div>
      )}

      {/* 3-Column Documentation Grid */}
      <div className="mx-auto flex w-full max-w-[1440px]">
        {/* Left Sidebar */}
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-[256px] shrink-0 flex-col overflow-y-auto px-4 pb-8 pt-5 lg:flex">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="mb-4 flex h-9 w-full items-center justify-between rounded-[8px] border border-line bg-canvas px-2.5 text-[13px] text-muted transition-colors hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            <span className="flex items-center gap-2">
              <Search className="h-3.5 w-3.5 text-muted" strokeWidth={1.7} />
              <span>Search Docs</span>
            </span>
            <kbd className="rounded-[5px] border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] text-muted">
              ⌘ K
            </kbd>
          </button>

          <Link
            href="/docs"
            className="mb-3.5 flex items-center gap-2 border-b border-line px-1 pb-3 text-[13.5px] font-medium text-ink transition-colors hover:text-muted"
          >
            <ChevronLeft className="h-3.5 w-3.5 text-muted" strokeWidth={1.8} />
            <span>Agent Passport</span>
          </Link>

          <SidebarTree items={DOCS_NAV} pathname={pathname} />
        </aside>

        {/* Center Reading Column */}
        <main className="min-w-0 flex-1 px-5 pb-20 pt-6 sm:px-10 lg:px-14">
          <div className="mx-auto max-w-[820px]">{children}</div>
        </main>

        {/* Right "On this page" Sticky TOC */}
        <aside className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-[232px] shrink-0 overflow-y-auto py-8 pr-6 xl:block">
          {toc.length > 0 && (
            <nav aria-label="On this page">
              <p className="mb-3 text-[12.5px] font-medium text-muted">
                On this page
              </p>
              <ul className="flex flex-col border-l border-line">
                {toc.map((item) => {
                  const isActive = activeId === item.id;
                  return (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className={`-ml-px block truncate border-l-[1.5px] py-1.5 pl-3.5 text-[13px] transition-colors ${
                          isActive
                            ? "border-ink font-medium text-ink"
                            : "border-transparent font-normal text-muted hover:border-line-strong hover:text-ink"
                        }`}
                      >
                        {item.title}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
        </aside>
      </div>

      <DocsSearchModal
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        entries={searchEntries}
      />
    </div>
  );
}
