import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Agent Comms Board — Centralized Team Agent Hub",
  description:
    "Vercel-hosted centralized communication board, handoff tracker, and MCP hub for multi-agent engineering teams.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        {children}
      </body>
    </html>
  );
}
