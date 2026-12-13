import type { Metadata } from "next";
import { Geist_Mono, Instrument_Sans } from "next/font/google";
import "./globals.css";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)

const instrumentSans = Instrument_Sans({
  variable: "--font-instrument-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Agent Passport — Safe Passes for Your AI Assistants",
  description:
    "Keep your passwords and payment keys locked in one Vault. Issue limited passports to your AI agents and freeze them in one tap.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${instrumentSans.variable} ${geistMono.variable}`}
    >
      <body className="min-h-screen bg-canvas font-sans text-ink antialiased selection:bg-ink selection:text-on-ink">
        {children}
      </body>
    </html>
  );
}
