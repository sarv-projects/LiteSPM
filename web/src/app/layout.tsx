import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const SHARE_DESCRIPTION = "Discover, preview, install and manage MCP servers, skills and plugins across supported AI coding agents. Local-first, reviewable, reversible.";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"),
  title: "LiteSPM — The package manager for AI agents",
  description: SHARE_DESCRIPTION,
  keywords: [
    "MCP",
    "Model Context Protocol",
    "agent skills",
    "SKILL.md",
    "plugins",
    "LiteSPM",
    "capability registry",
    "Claude Code",
    "Codex",
    "OpenCode",
  ],
  authors: [{ name: "LiteSPM" }],
  applicationName: "LiteSPM",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "any" },
      { url: "/brand/icon.svg", type: "image/svg+xml" },
    ],
    shortcut: "/icon.svg",
    apple: "/brand/icon.svg",
  },
  openGraph: {
    title: "LiteSPM — The package manager for AI agents",
    description: SHARE_DESCRIPTION,
    siteName: "LiteSPM",
    type: "website",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "LiteSPM — The package manager for AI agents" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "LiteSPM — The package manager for AI agents",
    description: SHARE_DESCRIPTION,
    images: ["/og.png"],
  },
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable}`}>
      <head>
        {/* esbuild keepNames injects __name() into next-themes' serialized inline script */}
        <script
          dangerouslySetInnerHTML={{
            __html: "window.__name=window.__name||function(t){return t};",
          }}
        />
      </head>
      <body
        className="font-sans antialiased bg-background text-foreground"
      >
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
          {children}
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
