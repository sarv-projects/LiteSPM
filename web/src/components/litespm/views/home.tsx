"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Bookmark,
  Cable,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  Flame,
  History,
  Minus,
  Package,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Terminal,
  Trophy,
  Undo2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useApp, exploreHash } from "@/lib/litespm/router";
import { formatCompact, formatFull, formatDate, displayPackageName, formatVersion } from "@/lib/litespm/format";
import { useRecentlyViewed } from "@/lib/litespm/hooks";

function TermHint({ term, hint }: { term: string; hint: string }) {
  return (
    <abbr
      title={hint}
      aria-label={`${term}: ${hint}`}
      tabIndex={0}
      className="cursor-help border-b border-dotted border-muted-foreground/60 no-underline decoration-dotted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand rounded-xs"
    >
      {term}
    </abbr>
  );
}
import type {
  CatalogHit,
  CatalogListResponse,
  CatalogStatsResponse,
  FeaturedResponse,
  TrendingItem,
} from "@/lib/litespm/types";
import facts from "@/lib/litespm/site-facts.json";
import { IN_AGENT } from "@/lib/litespm/in-agent";
import { InstallBar } from "../install-bar";
import { NavLink } from "../nav-link";
import { TerminalHero } from "../terminal";
import { KindBadge, SectionHeading } from "../primitives";
import { PopularBundles } from "./bundles";

const HERO_TASK_CHIPS = [
  { label: "GitHub", q: "github" },
  { label: "Read PDFs", q: "pdf" },
  { label: "Browser & Web", q: "browser" },
  { label: "Databases", q: "postgres" },
  { label: "UI Design", q: "frontend design" },
] as const;

function normalizeTopKey(hit: CatalogHit): string {
  const cleaned = displayPackageName(hit.name)
    .toLowerCase()
    .replace(/[@/_.-]+/g, " ")
    .replace(/\b(mcp\s+server|mcp|server|skill|plugin|official)\b/g, " ")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
  return cleaned || hit.id;
}

function dedupeTopHits(items: CatalogHit[], limit = 8, maxPerPublisher = 1): CatalogHit[] {
  const seen = new Set<string>();
  const pubCount = new Map<string, number>();
  const out: CatalogHit[] = [];
  for (const item of items) {
    const key = normalizeTopKey(item);
    if (seen.has(key)) continue;
    const pub = (item.publisher?.name || item.publisher?.url || "").trim().toLowerCase();
    if (pub && maxPerPublisher > 0 && (pubCount.get(pub) ?? 0) >= maxPerPublisher) continue;
    seen.add(key);
    if (pub) pubCount.set(pub, (pubCount.get(pub) ?? 0) + 1);
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

const GOAL_LABELS: Record<string, string> = {
  coding: "Coding & Development",
  web: "Websites & Design",
  data: "Data & Analytics",
  research: "Research & Learning",
  productivity: "Productivity & Workflow",
  automation: "Testing & Automation",
  infrastructure: "Cloud & Infrastructure",
  security: "Security & Identity",
  business: "Business & Finance",
  communication: "Communication & Social",
  media: "Media & Content",
  other: "Other",
};

const INTERACTIVE_DEMO_STEPS = [
  {
    id: "agent",
    step: "1. Choose agent",
    command: "litespm host detect",
    output: [
      "claude-code   config found (~/.claude.json) · verified",
      "opencode      config found (~/.config/opencode/opencode.jsonc) · verified",
      "codex         ready (~/.codex/config.toml)",
    ],
  },
  {
    id: "package",
    step: "2. Choose package",
    command: "litespm search \"read pdfs\" --installable",
    output: [
      "skill:anthropics:pdf                                        [installable]",
      "skill:anthropics:docx                                       [installable]",
      "mcp:builtin:mcp-registry:io.github.upstash-context7         [installable]",
    ],
  },
  {
    id: "review",
    step: "3. Review changes",
    command: "litespm install github --agent claude-code --dry-run",
    output: [
      "Target: ~/.claude.json (CAS backup staged)",
      "+ mcpServers.github = { command: \"npx\", args: [\"-y\", \"@modelcontextprotocol/server-github\"] }",
      "No files written (--dry-run). Approve to apply.",
    ],
  },
  {
    id: "verify",
    step: "4. Verify in agent",
    command: "litespm list && claude mcp list",
    output: [
      "Setup applied: github -> claude-code (backup recorded)",
      "Needs verification: restart claude-code or run /mcp to confirm tools load",
      "Restore anytime: litespm restore <installId> (checks for later edits)",
    ],
  },
] as const;

type ExploreTab = "ranked" | "goals" | "bundles" | "featured" | "trending";

const EXPLORE_TABS: Array<{ id: ExploreTab; label: string; icon: React.ElementType }> = [
  { id: "ranked", label: "Ranked", icon: Trophy },
  { id: "goals", label: "By goal", icon: Sparkles },
  { id: "bundles", label: "Bundles", icon: Package },
  { id: "featured", label: "Featured", icon: Bookmark },
  { id: "trending", label: "Trending", icon: Flame },
];

type ShowcaseTab = "connect" | "preview" | "undo";

const TOP_AGENTS: Array<{ name: string; id: string; tag: string }> = [
  { name: "Claude Code", id: "claude-code", tag: "CLI" },
  { name: "Cursor", id: "cursor", tag: "IDE" },
  { name: "GitHub Copilot", id: "github-copilot", tag: "IDE" },
  { name: "OpenAI Codex", id: "codex", tag: "CLI" },
  { name: "Gemini CLI", id: "gemini-cli", tag: "CLI" },
  { name: "VS Code", id: "vscode", tag: "IDE" },
  { name: "Windsurf", id: "windsurf", tag: "IDE" },
  { name: "Zed", id: "zed", tag: "IDE" },
  { name: "Cline", id: "cline", tag: "Extension" },
  { name: "OpenCode", id: "opencode", tag: "CLI" },
  { name: "Roo Code", id: "roo-code", tag: "Extension" },
  { name: "Kilo Code", id: "kilo-code", tag: "Extension" },
  { name: "Amp", id: "amp", tag: "CLI" },
  { name: "Grok Build", id: "grok-build", tag: "CLI" },
  { name: "Kiro CLI", id: "kiro-cli", tag: "CLI" },
  { name: "Devin", id: "devin", tag: "Agent" },
];

/** Inward-pinching bracket micro-interaction inspired by architectural CLI docs. */
function BracketLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden="true" className="text-brand/80 transition-transform duration-200 group-hover:translate-x-0.5">
        ▸
      </span>
      <span>{children}</span>
      <span aria-hidden="true" className="text-brand/80 transition-transform duration-200 group-hover:-translate-x-0.5">
        ◂
      </span>
    </span>
  );
}

/**
 * Hero stat. It used to count up from 0 when scrolled into view, so anyone
 * scrolling past (or a screenshot) saw a wrong number such as 69,148. The real
 * value is shown at once; the block's own rise-in is the only motion.
 */
function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  return <span className="tabular-nums">{format(value)}</span>;
}

export function HomeView() {
  const navigate = useApp((s) => s.navigate);
  const [stats, setStats] = React.useState<CatalogStatsResponse | null>(null);
  const [featured, setFeatured] = React.useState<FeaturedResponse | null>(null);
  const [trending, setTrending] = React.useState<TrendingItem[]>([]);
  const [topMcp, setTopMcp] = React.useState<CatalogHit[]>([]);
  const [topSkills, setTopSkills] = React.useState<CatalogHit[]>([]);
  const [statsError, setStatsError] = React.useState(false);
  const [featuredError, setFeaturedError] = React.useState(false);
  const [listsError, setListsError] = React.useState(false);
  const [showcaseTab, setShowcaseTab] = React.useState<ShowcaseTab>("connect");
  const [openAccordions, setOpenAccordions] = React.useState<Record<string, boolean>>({});
  const [exploreTab, setExploreTab] = React.useState<ExploreTab>("ranked");
  const selectedAgent = useApp((s) => s.selectedAgent);
  const setAgentPickerOpen = useApp((s) => s.setAgentPickerOpen);
  type InstallMode = "npm" | "curl" | "powershell";
  const [installMode, setInstallMode] = React.useState<InstallMode>("npm");
  const [heroQuery, setHeroQuery] = React.useState("");
  const setPalette = useApp((s) => s.setPalette);
  const { entries: recent } = useRecentlyViewed();

  // Pointer spotlight: write CSS variables straight to the element (one rAF
  // per frame, no React state), so moving the mouse never re-renders the page.
  const heroRef = React.useRef<HTMLElement>(null);
  const pointerFrame = React.useRef(0);
  const onHeroPointer = React.useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse") return;
    const el = heroRef.current;
    if (!el) return;
    const { clientX, clientY } = e;
    cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = requestAnimationFrame(() => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${clientX - r.left}px`);
      el.style.setProperty("--my", `${clientY - r.top}px`);
    });
  }, []);
  React.useEffect(() => () => cancelAnimationFrame(pointerFrame.current), []);

  const homeAbortRef = React.useRef<AbortController | null>(null);

  const loadHomeData = React.useCallback(() => {
    homeAbortRef.current?.abort();
    const controller = new AbortController();
    homeAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 10000);

    setStatsError(false);
    setFeaturedError(false);
    setListsError(false);

    const opts = { signal: controller.signal };

    fetch("/api/litespm/stats", opts)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: CatalogStatsResponse) => setStats(data))
      .catch((err) => {
        if (timedOut || err?.name !== "AbortError") setStatsError(true);
      });

    fetch("/api/litespm/featured", opts)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: FeaturedResponse) => setFeatured(data))
      .catch((err) => {
        if (timedOut || err?.name !== "AbortError") setFeaturedError(true);
      });

    fetch("/api/litespm/trending", opts)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: { items: TrendingItem[] }) => setTrending(data.items ?? []))
      .catch(() => {});

    Promise.all([
      fetch("/api/litespm/list?sort=stars&kind=mcp&installable=1&pageSize=32&facets=0", opts).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<CatalogListResponse>;
      }),
      fetch("/api/litespm/list?sort=stars&kind=skill&installable=1&pageSize=60&facets=0", opts).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<CatalogListResponse>;
      }),
    ])
      .then(([mcpData, skillData]) => {
        setTopMcp(dedupeTopHits(mcpData.items ?? [], 6, 1));
        setTopSkills(dedupeTopHits(skillData.items ?? [], 6, 1));
      })
      .catch((err) => {
        if (timedOut || err?.name !== "AbortError") setListsError(true);
      })
      .finally(() => window.clearTimeout(timeoutId));
  }, []);

  React.useEffect(() => {
    loadHomeData();
    return () => homeAbortRef.current?.abort();
  }, [loadHomeData]);

  // One number system (server/litespm/counts.ts): "listings" = unique listings.
  const counts = stats
    ? { ...stats.telemetry.counts, all: stats.counts?.uniqueListings ?? stats.telemetry.counts.all }
    : undefined;
  const cliVersion = Array.isArray(stats?.cli)
    ? stats.cli[0]?.version
    : ((stats?.cli as unknown as { version?: string })?.version ?? null);

  const steps = [
    {
      icon: Search,
      title: "Find it once",
      body: `Search ${counts ? formatFull(counts.all) : "the"} listings — MCP servers, skills and plugins — with publisher, source and installability stated up front.`,
    },
    {
      icon: Cable,
      title: "Choose your agents",
      body: `Target compatible hosts explicitly and preview the plan before applying it.`,
    },
    {
      icon: Undo2,
      title: "Remove or restore",
      body: "Managed changes are recorded in a ledger. Remove tracked entries or restore an eligible backup; review conflicts and later edits.",
    },
  ];

  return (
    <div className="flex flex-col">
      {/* ------------------------------- hero ------------------------------- */}
      <section
        ref={heroRef}
        onPointerMove={onHeroPointer}
        className="relative overflow-hidden border-b border-border/60"
      >
        {/* Background: masked grid and a soft spotlight that follows the pointer. */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="hero-grid absolute inset-0" />
          <div className="hero-spotlight absolute inset-0" />
        </div>

        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-16 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12 lg:py-20">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand-soft px-3 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-brand">
              <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-brand" />
              </span>
              {cliVersion ? `${formatVersion(cliVersion)} on npm` : "v0.6.0 on npm"} ·{" "}
              {(!cliVersion || cliVersion === "0.6.0")
                ? `50 MCP hosts (${stats?.hosts ?? facts.hosts} on main)`
                : `${stats?.hosts ?? facts.hosts} AI agents`}
            </p>

            <h1 className="mt-5 text-[clamp(2.35rem,5.2vw,4.15rem)] font-semibold leading-[1.02] tracking-[-0.04em] text-foreground">
              One command to power{" "}
              <span className="text-brand">every AI agent.</span>
            </h1>

            <p className="mt-4 max-w-[54ch] text-[15px] leading-relaxed text-muted-foreground sm:text-[16.5px]">
              Find and install from {counts ? `${formatFull(counts.all)} indexed` : "68,933 indexed"} ({stats ? `${formatFull(stats.installable)}` : "55,113"} installable) MCP servers, skills, and plugins across Claude Code, Cursor, Codex, Gemini CLI, and 46+ more — with dry-run preview diffs and backed-up rollback.
            </p>

            {/* Primary Action 1: Prominent search bar + 5 plain-English task chips */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const q = heroQuery.trim();
                navigate(
                  exploreHash(
                    { ...(q ? { q } : {}), installable: "1", ...(selectedAgent ? { host: selectedAgent } : {}) },
                    "all",
                  ),
                );
              }}
              className="mt-6 max-w-xl"
              role="search"
              aria-label="Search MCP servers, skills, and plugins"
            >
              <div className="group relative flex items-center rounded-xl border border-border/80 bg-card shadow-sm transition-all focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
                <Search className="pointer-events-none ml-3.5 h-4 w-4 shrink-0 text-muted-foreground group-focus-within:text-brand" aria-hidden="true" />
                <input
                  type="search"
                  value={heroQuery}
                  onChange={(e) => setHeroQuery(e.target.value)}
                  placeholder="Search 68,000+ MCP servers, skills & plugins..."
                  aria-label="Search 68,000+ MCP servers, skills & plugins"
                  className="h-12 w-full min-w-0 bg-transparent px-3 text-[14px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPalette(true)}
                  aria-label="Open quick search palette"
                  title="Open quick search (Ctrl+K / ⌘K)"
                  className="mr-2 hidden shrink-0 items-center gap-1 rounded-md border border-border/70 bg-muted/60 px-2 py-1 font-mono text-[11px] font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground sm:inline-flex"
                >
                  Ctrl K
                </button>
                <Button
                  type="submit"
                  size="sm"
                  className="mr-1.5 h-9 shrink-0 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-brand-foreground hover:bg-brand/90"
                >
                  Search
                </Button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="mr-0.5 text-[11.5px] font-medium text-muted-foreground">Try:</span>
                {HERO_TASK_CHIPS.map((chip) => (
                  <NavLink
                    key={chip.label}
                    to={exploreHash(
                      { q: chip.q, installable: "1", ...(selectedAgent ? { host: selectedAgent } : {}) },
                      "all",
                    )}
                    className="inline-flex items-center rounded-full border border-border/70 bg-card/80 px-2.5 py-1 text-[12px] font-medium text-foreground/85 transition-colors hover:border-brand/45 hover:bg-brand-soft hover:text-brand"
                  >
                    {chip.label}
                  </NavLink>
                ))}
              </div>
            </form>

            {/* Primary Action 2: Compact 1-line install pill with clean OS toggle */}
            <div className="mt-5 max-w-xl">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-0.5 text-[11.5px] font-medium">
                  <button
                    type="button"
                    aria-pressed={installMode === "npm"}
                    onClick={() => setInstallMode("npm")}
                    className={cn(
                      "rounded-md px-2.5 py-0.5 transition-colors",
                      installMode === "npm"
                        ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    npm
                  </button>
                  <button
                    type="button"
                    aria-pressed={installMode === "curl"}
                    onClick={() => setInstallMode("curl")}
                    className={cn(
                      "rounded-md px-2.5 py-0.5 transition-colors",
                      installMode === "curl"
                        ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    macOS / Linux
                  </button>
                  <button
                    type="button"
                    aria-pressed={installMode === "powershell"}
                    onClick={() => setInstallMode("powershell")}
                    className={cn(
                      "rounded-md px-2.5 py-0.5 transition-colors",
                      installMode === "powershell"
                        ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Windows
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setAgentPickerOpen(true)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline"
                >
                  {selectedAgent ? `Agent: ${selectedAgent}` : "Pick your agent"}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {installMode === "npm" && (
                <InstallBar command="npm install -g litespm" label="npm" />
              )}
              {installMode === "curl" && (
                <InstallBar
                  command={`curl -fsSL ${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/install.sh | sh`}
                  label="sh"
                />
              )}
              {installMode === "powershell" && (
                <InstallBar
                  command={`irm ${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/install.ps1 | iex`}
                  label="pwsh"
                />
              )}
              <p className="mt-2 text-[12px] text-muted-foreground">
                {installMode === "npm"
                  ? "Or switch to macOS / Linux or Windows for a standalone native binary — zero Node required."
                  : "Standalone native binary — zero Node required. Then run litespm to connect your agents."}
              </p>
            </div>

            <dl className="mt-7 grid max-w-lg grid-cols-3 gap-3 border-t border-border/50 pt-5">
              <NavLink
                to={exploreHash({})}
                className="flex flex-col transition-opacity hover:opacity-85"
                title={counts ? `${formatFull(counts.all)} unique listings (${stats ? formatFull(stats.installable) : "…"} installable). ${stats?.counts ? formatFull(stats.counts.catalogRows) : formatFull(facts.catalogRows)} raw catalog rows before exact duplicates are removed.` : "Listings"}
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-muted-foreground">
                  Listings
                  <span className="block text-[10px] text-muted-foreground/85">MCP, skills & plugins</span>
                </dt>
                <dd className="order-1 font-mono text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-foreground">
                  {counts ? <CountUp value={counts.all} format={(n) => formatFull(n)} /> : formatFull(facts.listings)}
                </dd>
              </NavLink>
              <NavLink
                to="/agents"
                className="flex flex-col transition-opacity hover:opacity-85"
                title="Agent hosts LiteSPM can configure"
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-muted-foreground">
                  MCP hosts
                  <span className="block text-[10px] text-muted-foreground/85">Published ({stats?.hosts ?? facts.hosts} on main)</span>
                </dt>
                <dd className="order-1 font-mono text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-foreground">
                  50
                </dd>
              </NavLink>
              <NavLink
                to={exploreHash({ installable: "1" })}
                className="flex flex-col transition-opacity hover:opacity-85"
                title={`${stats ? formatFull(stats.installable) : "55,113"} listings LiteSPM can install`}
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-brand">
                  Installable →
                  <span className="block text-[10px] text-muted-foreground/85">Compatible metadata</span>
                </dt>
                <dd className="order-1 font-mono text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-foreground">
                  {stats ? (
                    <CountUp value={stats.installable} format={(n) => formatFull(n)} />
                  ) : statsError ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    "55,113"
                  )}
                </dd>
              </NavLink>
            </dl>
            {statsError && (
              <p className="mt-2 flex items-center gap-2 text-[11.5px] text-muted-foreground">
                <span>Live catalog stats could not be loaded.</span>
                <button type="button" onClick={loadHomeData} className="font-medium text-brand hover:underline">
                  Retry
                </button>
              </p>
            )}
          </div>

          <div className="relative min-w-0">
            <div className="relative">
              {/* Architectural corner registration marks */}
              <span aria-hidden="true" className="pointer-events-none absolute -left-2 -top-2 h-3 w-3 border-l border-t border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -right-2 -top-2 h-3 w-3 border-r border-t border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-2 -left-2 h-3 w-3 border-b border-l border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-2 -right-2 h-3 w-3 border-b border-r border-brand/45" />
              <div className="glow-frame shadow-[0_30px_90px_-30px_rgba(16,185,129,0.35)]">
                <TerminalHero
                  framed
                  hostsCount={stats?.hosts ?? facts.hosts}
                  hostsLabel={`50 published hosts (${stats?.hosts ?? facts.hosts} on main)`}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* -------- Band 2: Dark Charcoal Product Showcase (Koyeb-style contrast) -------- */}
      <section
        className="relative overflow-hidden border-b border-white/10 bg-[#090d0c] py-16 text-zinc-100 sm:py-20"
        aria-labelledby="showcase-title"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/40 to-transparent"
        />
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div className="max-w-[56ch]">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-400">
                Built for flow, not config files
              </p>
              <h2
                id="showcase-title"
                className="mt-2 text-[clamp(1.85rem,3.6vw,2.65rem)] font-semibold leading-[1.08] tracking-[-0.035em] text-white"
              >
                No more breaking JSON files by hand.
              </h2>
            </div>

            <div
              role="tablist"
              aria-label="Product workflow"
              className="inline-flex flex-wrap gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1"
              onKeyDown={(e) => {
                const order = ["connect", "preview", "undo"] as const;
                const currentIdx = order.indexOf(showcaseTab);
                let nextIdx: number | null = null;
                if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % order.length;
                else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + order.length) % order.length;
                else if (e.key === "Home") nextIdx = 0;
                else if (e.key === "End") nextIdx = order.length - 1;
                if (nextIdx !== null) {
                  e.preventDefault();
                  const nextId = order[nextIdx];
                  setShowcaseTab(nextId);
                  const nextEl = e.currentTarget.querySelector<HTMLButtonElement>(`[data-workflow-tab="${nextId}"]`);
                  nextEl?.focus();
                }
              }}
            >
              {(
                [
                  { id: "connect", label: "Connect once" },
                  { id: "preview", label: "Preview before write" },
                  { id: "undo", label: "Restore from backup" },
                ] as const
              ).map((tab) => {
                const active = showcaseTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    data-workflow-tab={tab.id}
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setShowcaseTab(tab.id)}
                    className={cn(
                      "rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors",
                      active
                        ? "bg-emerald-500 text-zinc-950 font-semibold shadow-sm"
                        : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100",
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={showcaseTab}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="mt-10 grid items-center gap-8 lg:grid-cols-[0.95fr_1.05fr] lg:gap-12"
            >
              {/* Left: Plain-English explanation for vibe coders & devs */}
              <div>
                {showcaseTab === "connect" && (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-300">
                      <Cable className="h-3.5 w-3.5" aria-hidden="true" />
                      Auto-detected agents
                    </span>
                    <h3 className="mt-4 text-[24px] font-semibold leading-tight tracking-tight text-white">
                      Install once. Every coding agent stays in sync.
                    </h3>
                    <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
                      Every AI tool hides its settings in a different folder and format. LiteSPM finds Claude Code, Cursor, Codex, Gemini CLI, and {Math.max(1, (stats?.hosts ?? facts.hosts) - 4)}+ more automatically — so you never hunt for config paths again.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-[13.5px] text-zinc-300">
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Writes native JSON, JSONC, or TOML for each agent
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Port your entire tool stack from one agent to another
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        100% local on your machine — no account or cloud proxy
                      </li>
                    </ul>
                  </>
                )}

                {showcaseTab === "preview" && (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-300">
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      Zero blind edits
                    </span>
                    <h3 className="mt-4 text-[24px] font-semibold leading-tight tracking-tight text-white">
                      See every line before anything touches your files.
                    </h3>
                    <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
                      Before adding an MCP server or skill, LiteSPM shows the exact diff, required API keys, and target config files. Your comments, formatting, and existing servers stay untouched.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-[13.5px] text-zinc-300">
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Side-by-side plan and diff preview on every install
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Preserves your comments and existing keys intact
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Secrets stay in your local keychain or env vars
                      </li>
                    </ul>
                  </>
                )}

                {showcaseTab === "undo" && (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-300">
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Backed-up restore
                    </span>
                    <h3 className="mt-4 text-[24px] font-semibold leading-tight tracking-tight text-white">
                      Try new tools safely. Restore from a saved backup.
                    </h3>
                    <p className="mt-3 text-[15px] leading-relaxed text-zinc-400">
                      Every install snapshots your previous config first. You can remove a tracked entry or restore a saved backup — restore requires an existing backup and is blocked if later manual edits changed the file.
                    </p>
                    <ul className="mt-5 space-y-2.5 text-[13.5px] text-zinc-300">
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Automatic snapshot saved before every single change
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Clean uninstall removes only what LiteSPM added
                      </li>
                      <li className="flex items-center gap-2.5">
                        <Check className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        Detects later manual edits so nothing is overwritten by accident
                      </li>
                    </ul>
                  </>
                )}
              </div>

              {/* Right: Crisp visual UI / diff / backup preview card */}
              <div className="rounded-2xl border border-white/10 bg-[#0f1513] p-5 shadow-[0_24px_70px_-24px_rgba(16,185,129,0.28)]">
                {showcaseTab === "connect" && (
                  <div>
                    <div className="flex items-center justify-between border-b border-white/10 pb-3">
                      <span className="font-mono text-[12px] font-medium text-zinc-300">
                        litespm host detect
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                        4 agents ready
                      </span>
                    </div>
                    <div className="mt-4 space-y-2.5">
                      {[
                        { agent: "Claude Code", path: "~/.claude.json", format: "JSON" },
                        { agent: "Cursor", path: "~/.cursor/mcp.json", format: "JSON" },
                        { agent: "OpenAI Codex", path: "~/.codex/config.toml", format: "TOML" },
                        { agent: "Gemini CLI", path: "~/.gemini/settings.json", format: "JSON" },
                      ].map((row) => (
                        <div
                          key={row.agent}
                          className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="text-[13.5px] font-semibold text-white">{row.agent}</p>
                            <p className="truncate font-mono text-[11.5px] text-zinc-400">{row.path}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                              {row.format}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                              <Check className="h-3 w-3" aria-hidden="true" />
                              Connected
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {showcaseTab === "preview" && (
                  <div>
                    <div className="flex items-center justify-between border-b border-white/10 pb-3">
                      <span className="font-mono text-[12px] text-zinc-300">
                        ~/.claude.json <span className="text-zinc-500">· diff preview</span>
                      </span>
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
                        +6 lines · 0 conflicts
                      </span>
                    </div>
                    <pre className="mt-4 overflow-x-auto rounded-xl border border-white/[0.07] bg-[#070b0a] p-4 font-mono text-[12px] leading-relaxed">
                      <code className="block text-zinc-500">{`  "mcpServers": {`}</code>
                      <code className="block text-zinc-500">{`    "filesystem": { ... },`}</code>
                      <code className="block rounded bg-emerald-500/15 px-1 text-emerald-300">{`+   "github": {`}</code>
                      <code className="block rounded bg-emerald-500/15 px-1 text-emerald-300">{`+     "command": "npx",`}</code>
                      <code className="block rounded bg-emerald-500/15 px-1 text-emerald-300">{`+     "args": ["-y", "@modelcontextprotocol/server-github"],`}</code>
                      <code className="block rounded bg-emerald-500/15 px-1 text-emerald-300">{`+     "env": { "GITHUB_TOKEN": "\${GITHUB_TOKEN}" }`}</code>
                      <code className="block rounded bg-emerald-500/15 px-1 text-emerald-300">{`+   }`}</code>
                      <code className="block text-zinc-500">{`  }`}</code>
                    </pre>
                    <div className="mt-3 flex items-center justify-between text-[12px] text-zinc-400">
                      <span>Backup will be saved before writing</span>
                      <span className="font-mono text-emerald-400">Apply changes? [Y/n]</span>
                    </div>
                  </div>
                )}

                {showcaseTab === "undo" && (
                  <div>
                    <div className="flex items-center justify-between border-b border-white/10 pb-3">
                      <span className="font-mono text-[12px] text-zinc-300">
                        litespm restore bak_9f4c2a
                      </span>
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
                        Verified SHA-256
                      </span>
                    </div>
                    <div className="mt-4 space-y-2.5">
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[12px] font-semibold text-emerald-300">
                            bak_9f4c2a · Restored
                          </span>
                          <span className="font-mono text-[11px] text-emerald-300/80">Just now</span>
                        </div>
                        <p className="mt-1 text-[12.5px] text-zinc-300">
                          Reverted <code className="font-mono text-white">~/.claude.json</code> and{" "}
                          <code className="font-mono text-white">~/.codex/config.toml</code> byte-for-byte with comments intact.
                        </p>
                      </div>
                      <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5">
                        <div className="flex items-center justify-between">
                          <span className="font-mono text-[12px] text-zinc-300">
                            bak_8e1b04 · Before GitHub MCP
                          </span>
                          <span className="font-mono text-[11px] text-zinc-500">2h ago</span>
                        </div>
                        <p className="mt-1 text-[12px] text-zinc-400">
                          2 files snapshotted · restore requires backup &amp; no later edits
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      {/* --------------------------- Band 3: Live Catalog Preview --------------------------- */}
      <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6" aria-labelledby="explore-title">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">/ One catalog, five ways in</p>
            <h2 id="explore-title" className="mt-1 text-[26px] font-semibold tracking-tight sm:text-[30px]">
              Explore the catalog
            </h2>
            <p className="mt-1 max-w-[64ch] text-[13px] text-muted-foreground">
              Browse top verified MCP servers and skills, filter by task, pick a starter bundle, or see what developers are installing right now.
            </p>
          </div>
          <Button variant="outline" className="group rounded-xl font-mono text-[12px] uppercase tracking-[0.06em]" onClick={() => navigate(exploreHash({ installable: "1" }))}>
            <BracketLabel>Open full marketplace</BracketLabel>
          </Button>
        </div>

        <div
          role="tablist"
          aria-label="Explore views"
          className="mt-6 flex flex-wrap gap-2 border-b border-border/60 pb-3"
          onKeyDown={(e) => {
            const currentIdx = EXPLORE_TABS.findIndex((t) => t.id === exploreTab);
            let nextIdx: number | null = null;
            if (e.key === "ArrowRight") nextIdx = (currentIdx + 1) % EXPLORE_TABS.length;
            else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + EXPLORE_TABS.length) % EXPLORE_TABS.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = EXPLORE_TABS.length - 1;
            if (nextIdx !== null) {
              e.preventDefault();
              const nextId = EXPLORE_TABS[nextIdx].id;
              setExploreTab(nextId);
              const nextEl = e.currentTarget.querySelector<HTMLButtonElement>(`[data-explore-tab="${nextId}"]`);
              nextEl?.focus();
            }
          }}
        >
          {EXPLORE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              data-explore-tab={tab.id}
              aria-selected={exploreTab === tab.id}
              tabIndex={exploreTab === tab.id ? 0 : -1}
              onClick={() => setExploreTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${exploreTab === tab.id ? "bg-brand-soft text-brand" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}
            >
              <tab.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {tab.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" className="mt-6">
          {exploreTab === "ranked" && (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-[12px] text-muted-foreground">
                  <Trophy className="h-3.5 w-3.5 text-brand" /> Popular installable MCP servers and agent skills
                </p>
                <button type="button" onClick={() => navigate(exploreHash({ sort: "rank", installable: "1" }))} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline">
                  Browse full catalog <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-5 space-y-10">
                <TopRail
                  title="Top MCP Servers"
                  viewAllLabel="Browse all MCP servers"
                  href={exploreHash({ sort: "stars", kind: "mcp", installable: "1" })}
                  items={topMcp}
                  error={listsError}
                  onRetry={loadHomeData}
                />
                <TopRail
                  title="Top Agent Skills"
                  viewAllLabel="Browse all skills"
                  href={exploreHash({ sort: "stars", kind: "skill", installable: "1" })}
                  items={topSkills}
                  error={listsError}
                  onRetry={loadHomeData}
                />
              </div>
            </div>
          )}

          {exploreTab === "goals" && stats && stats.goalCounts.length > 0 && (
            <div>
              <p className="text-[12px] text-muted-foreground">The editorial taxonomy groups listings by what you are building. Pick a goal to filter the marketplace.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                {stats.goalCounts
                  .filter(([goal]) => GOAL_LABELS[goal])
                  .sort(([a], [b]) => Number(a === "other") - Number(b === "other"))
                  .slice(0, 11)
                  .map(([goal, count]) => (
                    <button
                      key={goal}
                      type="button"
                      onClick={() => navigate(exploreHash({ goal, sort: "rank" }))}
                      className="group inline-flex items-center gap-2 rounded-full border border-border/70 bg-card px-4 py-2 text-[13px] font-medium text-foreground/90 transition-all hover:border-brand/40 hover:bg-brand-soft hover:text-brand"
                    >
                      {GOAL_LABELS[goal]}
                      <span className="rounded-full bg-muted/60 px-1.5 py-px font-mono text-[10.5px] text-muted-foreground group-hover:bg-brand/10 group-hover:text-brand/80">
                        {formatFull(count)}
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}

          {exploreTab === "bundles" && (
            <div>
              <p className="text-[12px] text-muted-foreground">Curated sets of installable MCP servers and skills for one job. One copyable command per item.</p>
              <div className="mt-4"><PopularBundles embedded /></div>
            </div>
          )}

          {exploreTab === "featured" && (
            <div>
              <p className="text-[12px] text-muted-foreground">Hand-picked collections from the current catalog release.</p>
              {featured
                ? featured.groups.map((group) => {
                    const entries = featured.entries.filter((e) => e.group === group.id);
                    return (
                      <div key={group.id} className="mt-6">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="text-[16px] font-semibold tracking-tight">{group.title}</h3>
                          <button type="button" onClick={() => navigate(group.viewAllHref)} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline">
                            {group.viewAllLabel} <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="mt-0.5 max-w-[64ch] text-[12.5px] text-muted-foreground">{group.blurb}</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {entries.map((entry) => (
                            <button
                              key={entry.id}
                              type="button"
                              onClick={() => navigate(`#/package/${encodeURIComponent(entry.linkKey)}`)}
                              className="group flex flex-col rounded-xl border border-border/70 bg-card p-4 text-left transition-all hover:border-brand/40 hover:shadow-[0_2px_18px_-8px_rgba(16,185,129,0.25)]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <KindBadge kind={entry.kind} />
                              </div>
                              <h4 className="mt-2.5 truncate text-[14.5px] font-semibold tracking-tight">{displayPackageName(entry.name)}</h4>
                              <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">{entry.useCase ?? entry.summary}</p>
                              <span className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground transition-colors group-hover:text-brand">
                                View package <ArrowRight className="h-3 w-3" />
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })
                : featuredError ? (
                  <div className="mt-4 flex items-center justify-between rounded-xl border border-border/70 bg-card p-5 text-[13px] text-muted-foreground">
                    <span>Could not load featured collections.</span>
                    <button type="button" onClick={loadHomeData} className="font-medium text-brand hover:underline">
                      Retry
                    </button>
                  </div>
                ) : <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[140px] animate-pulse rounded-xl border border-border/50 bg-muted/30" />)}</div>}
            </div>
          )}

          {exploreTab === "trending" && (
            <div>
              <p className="text-[12px] text-muted-foreground">When local view counts are available, they are shown. Otherwise the shelf uses labeled upstream install or star metrics.</p>
              {(trending.length > 0 || recent.length > 0) ? (
                <div className={`mt-4 grid gap-6 ${trending.length > 0 && recent.length > 0 ? "lg:grid-cols-2" : "grid-cols-1"}`}>
                  {trending.length > 0 && (
                    <div>
                      <h3 className="flex items-center gap-2 text-[14px] font-semibold"><Flame className="h-4 w-4 text-brand" /> Trending packages</h3>
                      <ul className="mt-3 space-y-2">
                        {trending.slice(0, 6).map((item, i) => (
                          <li key={item.linkKey}>
                            <button type="button" onClick={() => navigate(`#/package/${encodeURIComponent(item.linkKey)}`)} className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 text-left transition-colors hover:border-brand/40">
                              <span className="w-5 shrink-0 text-center font-mono text-[12px] font-semibold text-muted-foreground/80">{i + 1}</span>
                              <KindBadge kind={item.kind} />
                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{displayPackageName(item.name)}</span>
                              <span className="flex shrink-0 items-center gap-1 font-mono text-[11.5px] text-muted-foreground">{item.metricLabel ? item.metricLabel : <><Eye className="h-3 w-3" />{item.views} views</>}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {recent.length > 0 && (
                    <div>
                      <h3 className="flex items-center gap-2 text-[14px] font-semibold"><History className="h-4 w-4 text-brand" /> Your recent views</h3>
                      <ul className="mt-3 space-y-2">
                        {recent.slice(0, 6).map((entry) => (
                          <li key={entry.linkKey}>
                            <button type="button" onClick={() => navigate(`#/package/${encodeURIComponent(entry.linkKey)}`)} className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 text-left transition-colors hover:border-brand/40">
                              <Clock className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80" />
                              <KindBadge kind={entry.kind} />
                              <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{displayPackageName(entry.name)}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-4 rounded-xl border border-border/60 bg-card px-4 py-6 text-center text-[13px] text-muted-foreground">No trending data or recent views available yet.</p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* ----------------------- Band 4: Visual Comparison Matrix ----------------------- */}
      <section className="border-t border-border/60 bg-muted/15 py-16" aria-labelledby="compare-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-[60ch]">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
              / Why switch
            </p>
            <h2 id="compare-title" className="mt-1.5 text-[clamp(1.65rem,3vw,2.25rem)] font-semibold tracking-tight">
              Everything you need. Zero config headaches.
            </h2>
          </div>

          <div className="mt-8 overflow-x-auto rounded-2xl border border-border/70 bg-card shadow-sm">
            <table className="w-full min-w-[640px] border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b border-border/70 bg-muted/35 text-[11.5px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <th className="px-5 py-3.5">What you actually want</th>
                  <th className="bg-brand-soft/60 px-5 py-3.5 text-center text-brand">LiteSPM</th>
                  <th className="px-5 py-3.5 text-center">Manual copy-paste</th>
                  <th className="px-5 py-3.5 text-center">npx skills</th>
                  <th className="px-5 py-3.5 text-center">MCP Directories</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {(
                  [
                    {
                      feature: "MCP servers + Skills + Plugins in one place",
                      litespm: "check",
                      manual: "none",
                      npx: "Skills only",
                      dirs: "Discovery only",
                    },
                    {
                      feature: "Works across 50+ AI agents automatically",
                      litespm: "check",
                      manual: "none",
                      npx: "Skills only",
                      dirs: "none",
                    },
                    {
                      feature: "Preview exact changes before touching files",
                      litespm: "check",
                      manual: "none",
                      npx: "none",
                      dirs: "none",
                    },
                    {
                      feature: "Automatic backup & 1-command undo",
                      litespm: "check",
                      manual: "none",
                      npx: "none",
                      dirs: "none",
                    },
                    {
                      feature: "Free, open-source, runs locally (no account)",
                      litespm: "check",
                      manual: "check",
                      npx: "check",
                      dirs: "Account / SaaS",
                    },
                  ] as const
                ).map((row) => {
                  const renderCell = (val: string, highlight = false) => {
                    if (val === "check") {
                      return (
                        <span
                          className={cn(
                            "inline-flex h-6 w-6 items-center justify-center rounded-full",
                            highlight
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "bg-muted text-foreground/80",
                          )}
                          aria-label="Yes"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                        </span>
                      );
                    }
                    if (val === "none") {
                      return (
                        <span className="inline-flex items-center justify-center text-muted-foreground/45" aria-label="No">
                          <Minus className="h-4 w-4" aria-hidden="true" />
                        </span>
                      );
                    }
                    return (
                      <span className="inline-flex items-center rounded-full border border-border/70 bg-muted/40 px-2.5 py-0.5 text-[11.5px] font-medium text-muted-foreground">
                        {val}
                      </span>
                    );
                  };

                  return (
                    <tr key={row.feature} className="transition-colors hover:bg-muted/20">
                      <td className="px-5 py-3.5 font-medium text-foreground">{row.feature}</td>
                      <td className="bg-brand-soft/30 px-5 py-3.5 text-center">
                        {renderCell(row.litespm, true)}
                      </td>
                      <td className="px-5 py-3.5 text-center">{renderCell(row.manual)}</td>
                      <td className="px-5 py-3.5 text-center">{renderCell(row.npx)}</td>
                      <td className="px-5 py-3.5 text-center">{renderCell(row.dirs)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* --------------------- Band 5: Supported Agents Strip --------------------- */}
      <section className="border-t border-border/60 py-16" aria-labelledby="agents-strip-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
                / Universal compatibility
              </p>
              <h2 id="agents-strip-title" className="mt-1.5 text-[clamp(1.6rem,3vw,2.15rem)] font-semibold tracking-tight">
                Works with the AI agents you already use.
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate("#/agents")}
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand hover:underline"
            >
              View all {stats?.hosts ?? facts.hosts} agents <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-7 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-4">
            {TOP_AGENTS.map((agent) => (
              <button
                key={agent.id}
                type="button"
                onClick={() => navigate(`#/agent/${agent.id}`)}
                className="group flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card px-4 py-3 text-left transition-all hover:border-brand/45 hover:bg-brand-soft/30"
              >
                <span className="truncate text-[13.5px] font-medium text-foreground/90 group-hover:text-brand">
                  {agent.name}
                </span>
                <span className="shrink-0 rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] font-medium text-muted-foreground">
                  {agent.tag}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------ bottom CTA ------------------------------ */}
      <section className="border-t border-border/60 bg-muted/15">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-6 px-4 py-12 sm:px-6">
          <div>
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-brand">
              / Ready in 10 seconds
            </p>
            <h2 className="mt-1.5 text-[24px] font-semibold tracking-tight sm:text-[27px]">
              Give every AI agent superpowers.
            </h2>
            <p className="mt-1.5 max-w-[56ch] text-[13.5px] text-muted-foreground">
              Install the CLI once, pick from {counts ? formatFull(counts.all) : "68,933"} indexed listings ({stats ? formatFull(stats.installable) : "55,113"} installable) across 50 published MCP hosts ({stats?.hosts ?? facts.hosts} on main), and restore from a saved backup unless later edits block it.
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <InstallBar command="npm install -g litespm" label="npm" className="w-[320px]" />
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="h-10 flex-1 rounded-xl px-4"
                onClick={() => navigate("#/docs/getting-started")}
              >
                <Package className="h-4 w-4" /> Quickstart
              </Button>
              <Button
                variant="outline"
                className="h-10 flex-1 rounded-xl px-4"
                onClick={() => navigate("#/bundles")}
              >
                Browse bundles <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** 3-column MCP Market-style card grid sorted by real GitHub stars. */
function TopRail({
  title,
  viewAllLabel = "Browse all",
  href,
  items,
  error,
  onRetry,
}: {
  title: string;
  viewAllLabel?: string;
  href: string;
  items: CatalogHit[];
  error?: boolean;
  onRetry?: () => void;
}) {
  const navigate = useApp((s) => s.navigate);

  if (items.length === 0) {
    if (error) {
      return (
        <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-border/60 bg-card p-6">
          <h3 className="text-[18px] font-semibold tracking-tight">{title}</h3>
          <p className="text-[13px] text-muted-foreground">Could not load this list.</p>
          {onRetry && (
            <button type="button" onClick={onRetry} className="text-[12.5px] font-medium text-brand hover:underline">
              Try again
            </button>
          )}
        </div>
      );
    }
    return (
      <div>
        <div className="mb-4 flex items-center justify-between">
          <div className="h-6 w-48 animate-pulse rounded bg-muted/40" />
          <div className="h-8 w-40 animate-pulse rounded-full bg-muted/30" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-36 animate-pulse rounded-2xl border border-border/60 bg-muted/25" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[20px] font-semibold tracking-tight text-foreground sm:text-[22px]">{title}</h3>
        <button
          type="button"
          onClick={() => navigate(href)}
          className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-card px-4 py-1.5 text-[12.5px] font-medium text-foreground/85 transition-colors hover:border-brand/50 hover:bg-brand-soft/40 hover:text-brand"
        >
          {viewAllLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((hit) => {
          const name = displayPackageName(hit.name);
          const initial = (name.replace(/^[^a-zA-Z0-9]+/, "").charAt(0) || "L").toUpperCase();
          const categoryLabel = hit.goal ? (GOAL_LABELS[hit.goal] ?? hit.category) : hit.category;
          const shortCategory = (categoryLabel.split("&")[0]?.trim() || hit.category || "Tools").toUpperCase();
          return (
            <button
              key={hit.id}
              type="button"
              onClick={() => navigate(`#/package/${encodeURIComponent(hit.linkKey)}`)}
              className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border/75 bg-card p-5 pt-6 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:-translate-y-0.5 hover:border-brand/45 hover:shadow-[0_12px_28px_-14px_rgba(16,185,129,0.28)]"
            >
              {/* Subtle double-dotted top edge inspired by MCP Market */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-3 top-2 h-[5px] border-y border-dotted border-border/75"
              />

              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-foreground/90 font-mono text-[12px] font-bold text-background"
                    >
                      {initial}
                    </span>
                    <span className="truncate text-[15px] font-semibold tracking-tight text-foreground group-hover:text-brand">
                      {name}
                    </span>
                    {hit.publisher.verified && (
                      <BadgeCheck
                        className="h-4 w-4 shrink-0 text-brand"
                        aria-label={`Verified publisher: ${hit.publisher.name}`}
                      />
                    )}
                  </div>
                  <ArrowUpRight
                    className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-brand"
                    aria-hidden="true"
                  />
                </div>

                <p className="mt-2.5 line-clamp-2 text-[13px] leading-relaxed text-muted-foreground">
                  {hit.summary || `${hit.publisher.name} · ${categoryLabel}`}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 pt-1">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate rounded-full border border-border/80 bg-muted/30 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                    {shortCategory}
                  </span>
                  {hit.installable && (
                    <span
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                      title="Installable with one command"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      Installable
                    </span>
                  )}
                </div>

                {hit.stars != null && hit.stars > 0 ? (
                  <span
                    className="inline-flex shrink-0 items-center gap-1 font-mono text-[12px] font-medium text-foreground/80"
                    title={`${formatFull(hit.stars)} GitHub stars`}
                  >
                    <Star className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                    {formatCompact(hit.stars)}
                  </span>
                ) : (
                  <span className="shrink-0 truncate text-[11px] text-muted-foreground">
                    {hit.publisher.name}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
