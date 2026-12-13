import type { Metadata } from "next";
import "./globals.css";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
export const metadata: Metadata = {
  title: "Agent Passport Authority — Mission Control",
  description:
    "Cryptographic identities, attenuated multi-agent delegation, and monotone runtime safety for AI agents.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
