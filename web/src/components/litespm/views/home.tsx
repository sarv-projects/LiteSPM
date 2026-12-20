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
  Copy,
  Package,
  Pause,
  Play,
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
import hostsData from "../../../../data/hosts.json";
import { IN_AGENT } from "@/lib/litespm/in-agent";
import { InstallBar } from "../install-bar";
import { NavLink } from "../nav-link";
import { HERO_HOSTS, HERO_PRESETS, TerminalHero, type HeroHostId } from "../terminal";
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

const CURATED_TOP_MCP_EXCLUDE = /(?:^|[-_/])(labelhead|artist-momentum|rea)(?:$|[-_/])/i;

function curateTopMcp(items: CatalogHit[], limit = 6): CatalogHit[] {
  const preferred = items.filter((item) => {
    if (CURATED_TOP_MCP_EXCLUDE.test(item.name) || CURATED_TOP_MCP_EXCLUDE.test(item.slug)) return false;
    if (item.goal && item.goal.toLowerCase() === "other") return false;
    return true;
  });
  const primary = dedupeTopHits(preferred, limit, 1);
  if (primary.length >= limit) return primary;
  const seen = new Set(primary.map((i) => i.id));
  const fallback = dedupeTopHits(
    items.filter((i) => !seen.has(i.id) && !CURATED_TOP_MCP_EXCLUDE.test(i.name) && !CURATED_TOP_MCP_EXCLUDE.test(i.slug)),
    limit - primary.length,
    1,
  );
  return [...primary, ...fallback];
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
  { name: "Roo Code", id: "roo", tag: "Extension" },
  { name: "Kilo Code", id: "kilo-code", tag: "Extension" },
  { name: "Amp", id: "amp", tag: "CLI" },
  { name: "Grok Build", id: "grok-build", tag: "CLI" },
  { name: "Kiro CLI", id: "kiro-cli", tag: "CLI" },
  { name: "Devin", id: "devin", tag: "Agent" },
];

const PUBLISHED_HOSTS = hostsData as Array<{ id: string; name: string; format?: string }>;
const MARQUEE_SPLIT = Math.ceil(PUBLISHED_HOSTS.length / 2);
const MARQUEE_ROW_A = PUBLISHED_HOSTS.slice(0, MARQUEE_SPLIT);
const MARQUEE_ROW_B = PUBLISHED_HOSTS.slice(MARQUEE_SPLIT);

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
  const [showcaseApplied, setShowcaseApplied] = React.useState(false);
  const [heroHost, setHeroHost] = React.useState<HeroHostId>("claude-code");
  const [bentoHost, setBentoHost] = React.useState<"claude" | "codex" | "opencode">("claude");
  const [bentoBroken, setBentoBroken] = React.useState(false);
  const [heroPresetKey, setHeroPresetKey] = React.useState<string>("context7");
  const [heroInterrupted, setHeroInterrupted] = React.useState(false);
  const [marqueePaused, setMarqueePaused] = React.useState(false);
  const [openAccordions, setOpenAccordions] = React.useState<Record<string, boolean>>({});
  const [exploreTab, setExploreTab] = React.useState<ExploreTab>("ranked");
  const selectedAgent = useApp((s) => s.selectedAgent);
  const setAgentPickerOpen = useApp((s) => s.setAgentPickerOpen);
  type InstallMode = "npx" | "curl" | "powershell" | "npm";
  const [installMode, setInstallMode] = React.useState<InstallMode>("npm");
  const [heroQuery, setHeroQuery] = React.useState("");
  const setPalette = useApp((s) => s.setPalette);
  const { entries: recent } = useRecentlyViewed();
  const installBarRef = React.useRef<HTMLDivElement>(null);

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
  const homeTimeoutRef = React.useRef<number | null>(null);

  const loadHomeData = React.useCallback(() => {
    homeAbortRef.current?.abort();
    if (homeTimeoutRef.current !== null) {
      window.clearTimeout(homeTimeoutRef.current);
      homeTimeoutRef.current = null;
    }
    const controller = new AbortController();
    homeAbortRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      homeTimeoutRef.current = null;
      controller.abort();
    }, 10000);
    homeTimeoutRef.current = timeoutId;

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
      fetch("/api/litespm/list?sort=rank&kind=mcp&installable=1&pageSize=48&facets=0", opts).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<CatalogListResponse>;
      }),
      fetch("/api/litespm/list?sort=stars&kind=skill&installable=1&pageSize=60&facets=0", opts).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<CatalogListResponse>;
      }),
    ])
      .then(([mcpData, skillData]) => {
        setTopMcp(curateTopMcp(mcpData.items ?? [], 6));
        setTopSkills(dedupeTopHits(skillData.items ?? [], 6, 1));
      })
      .catch((err) => {
        if (timedOut || err?.name !== "AbortError") setListsError(true);
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if (homeTimeoutRef.current === timeoutId) {
          homeTimeoutRef.current = null;
        }
      });
  }, []);

  React.useEffect(() => {
    loadHomeData();
    return () => {
      homeAbortRef.current?.abort();
      if (homeTimeoutRef.current !== null) {
        window.clearTimeout(homeTimeoutRef.current);
        homeTimeoutRef.current = null;
      }
    };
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

  const activeHostSpec = HERO_HOSTS.find((h) => h.id === heroHost) ?? HERO_HOSTS[0];
  const activeHeroPreset = HERO_PRESETS[heroPresetKey] ?? HERO_PRESETS.context7;
  const snapshotDate = facts.releaseId.replace(/^rel-/, "").slice(0, 10);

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

        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 sm:py-12 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12 lg:py-14">
          <div className="min-w-0">
            <p className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand-soft px-3 py-1 font-mono text-[11px] font-semibold tracking-[0.06em] text-brand">
              <span className="inline-flex h-1.5 w-1.5 rounded-full bg-brand" aria-hidden="true" />
              {cliVersion ? formatVersion(cliVersion) : `v${facts.npmVersion.replace(/^v/, "")}`} ·{" "}
              50 released hosts ({stats?.hosts ?? facts.hosts} on main) · {formatFull(counts?.all ?? facts.listings)} listings
            </p>

            <h1 className="mt-4 text-[clamp(2.2rem,4.7vw,3.65rem)] font-semibold leading-[1.03] tracking-[-0.04em] text-foreground">
              One package manager{" "}
              <span className="text-brand">for every AI agent.</span>
            </h1>

            <p className="mt-3.5 max-w-[54ch] text-[15px] leading-relaxed text-muted-foreground sm:text-[16px]">
              Search MCP servers, skills, and plugins.{" "}
              <strong className="font-medium text-foreground">Preview exact config diffs before writing, and undo in one command.</strong>
            </p>

            {/* Primary Action 1: Prominent search bar + interactive task chips wired to live preview */}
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
                  onChange={(e) => {
                    const val = e.target.value;
                    setHeroQuery(val);
                    setHeroInterrupted(true);
                    const lower = val.toLowerCase();
                    if (lower.includes("pdf")) setHeroPresetKey("pdf");
                    else if (lower.includes("git")) setHeroPresetKey("github");
                    else if (lower.includes("play") || lower.includes("brow") || lower.includes("web")) setHeroPresetKey("browser");
                    else if (lower.includes("post") || lower.includes("sql") || lower.includes("data")) setHeroPresetKey("postgres");
                    else if (lower.includes("ui") || lower.includes("front") || lower.includes("design")) setHeroPresetKey("frontend design");
                    else if (lower.includes("doc") || lower.includes("context")) setHeroPresetKey("context7");
                  }}
                  placeholder="Search 68,000+ MCP servers, skills & plugins..."
                  aria-label="Search 68,000+ MCP servers, skills & plugins"
                  className="h-12 w-full min-w-0 bg-transparent px-3 text-[14px] text-foreground placeholder:text-muted-foreground/80 focus:outline-none focus-visible:outline-none"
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
                  className="litespm-keycap mr-1.5 h-9 shrink-0 rounded-lg bg-brand px-3.5 text-[13px] font-semibold text-brand-foreground hover:bg-brand/90"
                >
                  Search
                </Button>
              </div>
              <div className="mt-2.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                <span className="mr-0.5 shrink-0 text-[11.5px] font-medium text-muted-foreground">Preview:</span>
                {HERO_TASK_CHIPS.map((chip) => {
                  const active = heroPresetKey === chip.q;
                  return (
                    <button
                      key={chip.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setHeroPresetKey(chip.q);
                        setHeroInterrupted(true);
                      }}
                      className={cn(
                        "inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        active
                          ? "border-brand/50 bg-brand-soft text-brand font-semibold"
                          : "border-border/70 bg-card/80 text-foreground/85 hover:border-brand/45 hover:bg-brand-soft hover:text-brand",
                      )}
                    >
                      {chip.label}
                    </button>
                  );
                })}
                <NavLink
                  to={exploreHash({ installable: "1", ...(selectedAgent ? { host: selectedAgent } : {}) }, "all")}
                  className="ml-1 inline-flex shrink-0 items-center whitespace-nowrap text-[11.5px] font-medium text-brand hover:underline"
                >
                  All →
                </NavLink>
              </div>
            </form>

            {/* Primary Action 2: Native installer first (no Node required), npm with Node 18+ bounds */}
            <div ref={installBarRef} className="mt-5 max-w-xl">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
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
                    aria-pressed={installMode === "npx"}
                    onClick={() => setInstallMode("npx")}
                    className={cn(
                      "rounded-md px-2.5 py-0.5 transition-colors",
                      installMode === "npx"
                        ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    npx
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
                    curl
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
                    ps1
                  </button>
                </div>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Sigstore-verified · v{facts.npmVersion}
                </span>
              </div>

              {installMode === "npm" && (
                <InstallBar
                  command="npm install -g litespm"
                  label="npm"
                  copyLabel="Copy LiteSPM CLI npm install command"
                  copiedLabel="Copied LiteSPM CLI npm install command"
                />
              )}
              {installMode === "npx" && (
                <InstallBar
                  command="npx litespm"
                  label="npx"
                  copyLabel="Copy LiteSPM zero-install npx command"
                  copiedLabel="Copied LiteSPM zero-install npx command"
                />
              )}
              {installMode === "curl" && (
                <InstallBar
                  command={`curl -fsSL ${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/install.sh | sh`}
                  label="sh"
                  copyLabel="Copy LiteSPM CLI shell install command"
                  copiedLabel="Copied LiteSPM CLI shell install command"
                />
              )}
              {installMode === "powershell" && (
                <InstallBar
                  command={`irm ${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/install.ps1 | iex`}
                  label="pwsh"
                  copyLabel="Copy LiteSPM CLI PowerShell install command"
                  copiedLabel="Copied LiteSPM CLI PowerShell install command"
                />
              )}
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
                <span>Claude Code · Cursor · Codex · Copilot · Gemini · OpenCode</span>
                <NavLink to="/agents" className="font-medium text-brand hover:underline">
                  +{Math.max(0, (stats?.hosts ?? facts.hosts) - 6)} more →
                </NavLink>
              </p>
            </div>

            <dl className="mt-7 grid max-w-lg grid-cols-3 gap-3 border-t border-border/50 pt-5">
              <div
                className="relative flex flex-col transition-opacity hover:opacity-85"
                title={counts ? `${formatFull(counts.all)} unique listings (${stats ? formatFull(stats.installable) : "…"} installable). ${stats?.counts ? formatFull(stats.counts.catalogRows) : formatFull(facts.catalogRows)} raw catalog rows before exact duplicates are removed.` : "Listings"}
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-muted-foreground">
                  <NavLink to={exploreHash({})} className="after:absolute after:inset-0">
                    Listings
                  </NavLink>
                  <span className="block text-[10px] text-muted-foreground/85">MCP, skills & plugins</span>
                </dt>
                <dd className="order-1 font-mono text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-foreground">
                  {counts ? <CountUp value={counts.all} format={(n) => formatFull(n)} /> : formatFull(facts.listings)}
                </dd>
              </div>
              <div
                className="relative flex flex-col transition-opacity hover:opacity-85"
                title="Agent hosts LiteSPM can configure"
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-muted-foreground">
                  <NavLink to="/agents" className="after:absolute after:inset-0">
                    MCP hosts
                  </NavLink>
                  <span className="block text-[10px] text-muted-foreground/85">{facts.skillTargets} skill targets</span>
                </dt>
                <dd className="order-1 font-mono text-[clamp(1.5rem,3vw,2rem)] font-semibold tracking-tight text-foreground">
                  {stats?.hosts ?? facts.hosts}
                </dd>
              </div>
              <div
                className="relative flex flex-col transition-opacity hover:opacity-85"
                title={`${stats ? formatFull(stats.installable) : "55,113"} listings LiteSPM can install`}
              >
                <dt className="order-2 mt-0.5 text-[11.5px] font-medium text-brand">
                  <NavLink to={exploreHash({ installable: "1" })} className="after:absolute after:inset-0">
                    Installable →
                  </NavLink>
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
              </div>
            </dl>
            <p className="mt-2 font-mono text-[11px] text-muted-foreground/85">
              Catalog snapshot: {snapshotDate} · 50 released hosts in v{facts.npmVersion} ({facts.hosts} on main, {facts.remoteHosts} remote-capable)
            </p>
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
            {/* Subtle GPU-only radial spotlight drift behind TerminalHero */}
            <div
              aria-hidden="true"
              className="terminal-spotlight-drift pointer-events-none absolute -inset-8 -z-10 rounded-full bg-[radial-gradient(circle_at_50%_45%,rgba(16,185,129,0.22),transparent_68%)] blur-2xl"
            />
            {/* Host-synced morphing pills */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div
                className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border/70 bg-card/90 p-1 shadow-xs"
                role="group"
                aria-label="Preview terminal for agent host"
              >
                {HERO_HOSTS.map((host) => {
                  const active = heroHost === host.id;
                  return (
                    <button
                      key={host.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setHeroHost(host.id)}
                      className={cn(
                        "relative rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        active ? "font-semibold text-brand-foreground" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="hero-host-pill"
                          transition={{ type: "spring", stiffness: 440, damping: 32 }}
                          className="absolute inset-0 rounded-lg bg-brand shadow-xs"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative flex items-center gap-1.5">
                        {host.name}
                        <span className={cn("font-mono text-[9.5px] opacity-80", active ? "text-brand-foreground" : "text-muted-foreground")}>
                          {host.format}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Candidate Package Provenance Card — surfaces trust BEFORE copying any command */}
            <div className="mb-3 rounded-xl border border-border/75 bg-card/95 p-3 shadow-xs backdrop-blur-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-brand-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-brand">
                      {activeHeroPreset.kind}
                    </span>
                    <span className="truncate text-[13px] font-semibold text-foreground">
                      {activeHeroPreset.name}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Installable
                    </span>
                  </div>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                    <span>{activeHeroPreset.repo}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeHeroPreset.repoStars}</span>
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    {activeHeroPreset.provenanceNote}
                  </p>
                </div>
                <NavLink
                  to={`/package/${encodeURIComponent(activeHeroPreset.linkKey)}`}
                  className="shrink-0 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1 text-[11.5px] font-medium text-foreground transition-colors hover:border-brand/50 hover:text-brand"
                >
                  Inspect →
                </NavLink>
              </div>
            </div>

            <div className="relative">
              {/* Architectural corner registration marks */}
              <span aria-hidden="true" className="pointer-events-none absolute -left-2 -top-2 h-3 w-3 border-l border-t border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -right-2 -top-2 h-3 w-3 border-r border-t border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-2 -left-2 h-3 w-3 border-b border-l border-brand/45" />
              <span aria-hidden="true" className="pointer-events-none absolute -bottom-2 -right-2 h-3 w-3 border-b border-r border-brand/45" />
              <div className="glow-frame shadow-[0_30px_90px_-30px_rgba(16,185,129,0.35)]">
                <TerminalHero
                  framed
                  activeHost={heroHost}
                  activePreset={activeHeroPreset}
                  interrupted={heroInterrupted}
                  hostsCount={stats?.hosts ?? facts.hosts}
                  hostsLabel={`${stats?.hosts ?? facts.hosts} MCP hosts (50 in v${facts.npmVersion.replace(/^v/, "")})`}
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
            >
              {(
                [
                  { id: "connect", label: "Connect once" },
                  { id: "preview", label: "Preview before write" },
                  { id: "undo", label: "Restore from backup" },
                ] as const
              ).map((tab, idx, arr) => {
                const active = showcaseTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`showcase-tab-${tab.id}`}
                    data-workflow-tab={tab.id}
                    aria-selected={active}
                    aria-controls={`showcase-panel-${tab.id}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setShowcaseTab(tab.id)}
                    onKeyDown={(e) => {
                      let nextIdx: number | null = null;
                      if (e.key === "ArrowRight") nextIdx = (idx + 1) % arr.length;
                      else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + arr.length) % arr.length;
                      else if (e.key === "Home") nextIdx = 0;
                      else if (e.key === "End") nextIdx = arr.length - 1;
                      if (nextIdx !== null) {
                        e.preventDefault();
                        e.stopPropagation();
                        const nextId = arr[nextIdx].id;
                        setShowcaseTab(nextId);
                        const tablist = e.currentTarget.parentElement;
                        const nextEl = tablist?.querySelector<HTMLButtonElement>(`[data-workflow-tab="${nextId}"]`);
                        nextEl?.focus();
                      }
                    }}
                    className={cn(
                      "relative whitespace-nowrap rounded-lg px-3.5 py-2 text-[13px] font-medium transition-colors",
                      active
                        ? "text-zinc-950 font-semibold"
                        : "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="showcase-tab-pill"
                        transition={{ type: "spring", stiffness: 440, damping: 34 }}
                        className="absolute inset-0 rounded-lg bg-emerald-500 shadow-sm"
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={showcaseTab}
              role="tabpanel"
              id={`showcase-panel-${showcaseTab}`}
              aria-labelledby={`showcase-tab-${showcaseTab}`}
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

              {/* Right: Crisp visual UI / diff / backup preview card (min-h locked for 0.000 CLS) */}
              <div className="min-h-[348px] rounded-2xl border border-white/10 bg-[#0f1513] p-5 shadow-[0_24px_70px_-24px_rgba(16,185,129,0.28)] flex flex-col justify-between">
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
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      <span className="font-mono text-[12px] text-zinc-300">
                        ~/.claude.json{" "}
                        <span className="text-zinc-500">
                          {showcaseApplied ? "· applied" : "· --dry-run preview"}
                        </span>
                      </span>
                      {/* Interactive Dry-Run -> Apply tactile switch */}
                      <div className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] p-0.5 font-mono text-[11px]">
                        <button
                          type="button"
                          aria-pressed={!showcaseApplied}
                          onClick={() => setShowcaseApplied(false)}
                          className={cn(
                            "rounded-md px-2 py-0.5 transition-colors",
                            !showcaseApplied
                              ? "bg-amber-400/20 text-amber-300 font-semibold"
                              : "text-zinc-400 hover:text-zinc-200",
                          )}
                        >
                          Dry-Run
                        </button>
                        <button
                          type="button"
                          aria-pressed={showcaseApplied}
                          onClick={() => setShowcaseApplied(true)}
                          className={cn(
                            "rounded-md px-2 py-0.5 transition-colors",
                            showcaseApplied
                              ? "bg-emerald-500 text-zinc-950 font-semibold"
                              : "text-zinc-400 hover:text-zinc-200",
                          )}
                        >
                          Apply
                        </button>
                      </div>
                    </div>
                    <pre
                      className={cn(
                        "mt-4 overflow-x-auto rounded-xl border p-4 font-mono text-[12px] leading-relaxed transition-colors duration-200 bg-[#070b0a]",
                        showcaseApplied
                          ? "border-emerald-500/40"
                          : "border-dashed border-amber-400/45",
                      )}
                    >
                      <code className="block text-zinc-500">{`  "mcpServers": {`}</code>
                      <code className="block text-zinc-500">{`    "filesystem": { ... },`}</code>
                      {[
                        `+   "github": {`,
                        `+     "command": "npx",`,
                        `+     "args": ["-y", "@modelcontextprotocol/server-github"],`,
                        `+     "env": { "GITHUB_TOKEN": "\${GITHUB_TOKEN}" }`,
                        `+   }`,
                      ].map((diffLine, idx) => (
                        <motion.code
                          key={`${showcaseApplied ? "apply" : "dry"}-${idx}`}
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.2, delay: idx * 0.045, ease: "easeOut" }}
                          className={cn(
                            "block rounded px-1 transition-colors duration-200",
                            showcaseApplied
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "border-l-2 border-dashed border-amber-400/60 bg-amber-400/10 text-amber-200",
                          )}
                        >
                          {diffLine}
                        </motion.code>
                      ))}
                      <code className="block text-zinc-500">{`  }`}</code>
                    </pre>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px] text-zinc-400">
                      {showcaseApplied ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Snapshot saved: bak_9f4c2a (just now)
                          </span>
                          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                            ✓ Written
                          </span>
                        </>
                      ) : (
                        <>
                          <span>No files written (--dry-run)</span>
                          <span className="font-mono text-amber-300">Toggle Apply to preview commit</span>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {showcaseTab === "undo" && (
                  <UndoSnapshotDemo />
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
              id={`explore-tab-${tab.id}`}
              data-explore-tab={tab.id}
              aria-selected={exploreTab === tab.id}
              aria-controls={`explore-panel-${tab.id}`}
              tabIndex={exploreTab === tab.id ? 0 : -1}
              onClick={() => setExploreTab(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${exploreTab === tab.id ? "bg-brand-soft text-brand" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"}`}
            >
              <tab.icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {tab.label}
            </button>
          ))}
        </div>

        <div
          role="tabpanel"
          id={`explore-panel-${exploreTab}`}
          aria-labelledby={`explore-tab-${exploreTab}`}
          className="mt-6"
        >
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

          {exploreTab === "goals" && (
            stats && stats.goalCounts.length > 0 ? (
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
            ) : statsError ? (
              <div className="flex items-center justify-between rounded-xl border border-border/70 bg-card p-5 text-[13px] text-muted-foreground">
                <span>Could not load catalog goals.</span>
                <button type="button" onClick={loadHomeData} className="font-medium text-brand hover:underline">
                  Retry
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-9 w-36 animate-pulse rounded-full border border-border/50 bg-muted/30" />
                ))}
              </div>
            )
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
                          {entries.map((entry, idx) => (
                            <motion.button
                              key={entry.id}
                              type="button"
                              initial={{ opacity: 0, y: 6 }}
                              animate={{ opacity: 1, y: 0 }}
                              transition={{ duration: 0.16, delay: Math.min(idx, 6) * 0.025, ease: "easeOut" }}
                              onClick={() => navigate(`#/package/${encodeURIComponent(entry.linkKey)}`)}
                              className="group flex flex-col rounded-xl border border-border/70 bg-card p-4 text-left transition-all duration-150 hover:-translate-y-1 hover:border-brand/50 hover:shadow-[0_12px_28px_-14px_rgba(16,185,129,0.3)]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <KindBadge kind={entry.kind} />
                              </div>
                              <h4 className="mt-2.5 truncate text-[14.5px] font-semibold tracking-tight">{displayPackageName(entry.name)}</h4>
                              <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">{entry.useCase ?? entry.summary}</p>
                              <span className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground transition-colors group-hover:text-brand">
                                View package <ArrowRight className="h-3 w-3" />
                              </span>
                            </motion.button>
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
                          <motion.li
                            key={item.linkKey}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.16, delay: Math.min(i, 6) * 0.025, ease: "easeOut" }}
                          >
                            <button
                              type="button"
                              onClick={() => navigate(`#/package/${encodeURIComponent(item.linkKey)}`)}
                              className="flex w-full items-center gap-3 rounded-xl border border-border/60 bg-card px-3.5 py-2.5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-[0_10px_24px_-14px_rgba(16,185,129,0.28)]"
                            >
                              <span className="w-5 shrink-0 text-center font-mono text-[12px] font-semibold text-muted-foreground/80">{i + 1}</span>
                              <KindBadge kind={item.kind} />
                              <span className="min-w-0 flex-1 truncate">
                                <span className="block truncate text-[13.5px] font-medium">{displayPackageName(item.name)}</span>
                                {item.publisher && (
                                  <span className="block truncate font-mono text-[10.5px] text-muted-foreground">
                                    {item.publisher}
                                  </span>
                                )}
                              </span>
                              <span className="flex shrink-0 items-center gap-1 font-mono text-[11.5px] text-muted-foreground">{item.metricLabel ? item.metricLabel : <><Eye className="h-3 w-3" />{item.views} views</>}</span>
                            </button>
                          </motion.li>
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

      {/* ----------------------- Band 4: Why Safe Bento Grid ----------------------- */}
      <section className="border-t border-border/60 bg-muted/15 py-16" aria-labelledby="compare-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="max-w-[60ch]">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
              / Why safe
            </p>
            <h2 id="compare-title" className="mt-1.5 text-[clamp(1.65rem,3vw,2.25rem)] font-semibold tracking-tight">
              Built to touch your configs without breaking them.
            </h2>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {/* Card 1: Interactive Surgical Diff with layoutId tabs */}
            <motion.article
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.44, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col justify-between rounded-2xl border border-border/75 bg-card p-6 transition-all duration-200 hover:-translate-y-1 hover:border-brand/50 hover:shadow-[0_18px_36px_-18px_rgba(16,185,129,0.28)] lg:col-span-2"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Surgical writes, never rewrites
                  </p>
                  <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5 font-mono text-[10.5px]">
                    {(
                      [
                        { id: "claude", label: "Claude Code" },
                        { id: "codex", label: "Codex" },
                        { id: "opencode", label: "OpenCode" },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setBentoHost(tab.id)}
                        className={cn(
                          "relative rounded-md px-2.5 py-1 transition-colors",
                          bentoHost === tab.id ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {bentoHost === tab.id && (
                          <motion.span
                            layoutId="bento-diff-tab"
                            transition={{ type: "spring", stiffness: 460, damping: 34 }}
                            className="absolute inset-0 rounded-md bg-card shadow-xs ring-1 ring-border/70"
                            aria-hidden="true"
                          />
                        )}
                        <span className="relative">{tab.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <h3 className="mt-2 text-[18px] font-semibold tracking-tight text-foreground">
                  Byte-offset merging preserves every comment and existing key.
                </h3>
                <p className="mt-1.5 max-w-[56ch] text-[13.5px] leading-relaxed text-muted-foreground">
                  LiteSPM never re-serializes your JSON, JSONC, or TOML. Switch hosts to preview the exact surgical insertion.
                </p>
              </div>
              <AnimatePresence mode="wait" initial={false}>
                <motion.pre
                  key={bentoHost}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="mt-5 overflow-x-auto rounded-xl border border-border/70 bg-[oklch(0.16_0.01_163)] p-4 font-mono text-[11.5px] leading-relaxed text-zinc-400"
                >
                  {bentoHost === "claude" && (
                    <>
                      <span className="block text-zinc-500">{"// ~/.claude.json"}</span>
                      <span className="block opacity-60">{"  \"mcpServers\": {"}</span>
                      <span className="block opacity-60">{"    \"local-db\": { \"command\": \"sqlite-mcp\" },"}</span>
                      <span className="litespm-diff-line block border-l-2 border-emerald-400 pl-2 text-emerald-300">
                        {"+   \"github\": { \"url\": \"https://api.githubcopilot.com/mcp/\" }"}
                      </span>
                      <span className="block opacity-60">{"  }"}</span>
                    </>
                  )}
                  {bentoHost === "codex" && (
                    <>
                      <span className="block text-zinc-500">{"# ~/.codex/config.toml"}</span>
                      <span className="block opacity-60">{"[mcp_servers.local_db]"}</span>
                      <span className="block opacity-60">{"command = \"sqlite-mcp\""}</span>
                      <span className="litespm-diff-line mt-1 block border-l-2 border-emerald-400 pl-2 text-emerald-300">
                        {"+ [mcp_servers.github]\n+ url = \"https://api.githubcopilot.com/mcp/\""}
                      </span>
                    </>
                  )}
                  {bentoHost === "opencode" && (
                    <>
                      <span className="block text-zinc-500">{"// ~/.config/opencode/opencode.jsonc"}</span>
                      <span className="block opacity-60">{"  // comments stay intact"}</span>
                      <span className="block opacity-60">{"  \"mcp\": { \"servers\": {"}</span>
                      <span className="litespm-diff-line block border-l-2 border-emerald-400 pl-2 text-emerald-300">
                        {"+   \"github\": { \"type\": \"remote\", \"url\": \"https://api.githubcopilot.com/mcp/\" }"}
                      </span>
                      <span className="block opacity-60">{"  } }"}</span>
                    </>
                  )}
                </motion.pre>
              </AnimatePresence>
            </motion.article>

            {/* Card 2: Interactive SHA-256 Backup & Restore Replay */}
            <motion.article
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.44, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col justify-between rounded-2xl border border-border/75 bg-card p-6 transition-all duration-200 hover:-translate-y-1 hover:border-brand/50 hover:shadow-[0_18px_36px_-18px_rgba(16,185,129,0.28)]"
            >
              <div>
                <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Pre-image backup &amp; undo
                </p>
                <h3 className="mt-2 text-[18px] font-semibold tracking-tight text-foreground">
                  Verified SHA-256 restore in one command.
                </h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                  Every write saves a pre-image backup first. Restore checks digests and refuses to clobber later manual edits.
                </p>
              </div>
              <div className="mt-5 space-y-2.5 rounded-xl border border-border/60 bg-muted/35 p-3.5 font-mono text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">state</span>
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={bentoBroken ? "broken" : "verified"}
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.16 }}
                      className={cn(
                        "rounded px-1.5 py-0.5 text-[10.5px] font-semibold",
                        bentoBroken
                          ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                          : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                      )}
                    >
                      {bentoBroken ? "drifted · unverified" : "sha256:9f4c2a… ✓"}
                    </motion.span>
                  </AnimatePresence>
                </div>
                <div className="rounded-md bg-[oklch(0.16_0.01_163)] px-2.5 py-2 text-emerald-300">
                  {bentoBroken ? "$ echo 'bad edit' >> ~/.claude.json" : "$ litespm restore --last"}
                </div>
                <button
                  type="button"
                  onClick={() => setBentoBroken((v) => !v)}
                  className="litespm-keycap inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-[11.5px] font-semibold text-brand-foreground hover:bg-brand/90"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {bentoBroken ? "Restore verified backup" : "Simulate config drift"}
                </button>
              </div>
            </motion.article>

            {/* Card 3: Koyeb-inspired 1-to-52 Host Fan-Out SVG Circuit Pulses */}
            <motion.article
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.44, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-col justify-between overflow-hidden rounded-2xl border border-border/75 bg-card p-6 transition-all duration-200 hover:-translate-y-1 hover:border-brand/50 hover:shadow-[0_18px_36px_-18px_rgba(16,185,129,0.28)] lg:col-span-3"
            >
              <div className="grid items-center gap-6 lg:grid-cols-[1fr_1.15fr]">
                <div>
                  <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                    <Cable className="h-3.5 w-3.5" aria-hidden="true" /> One command, {stats?.hosts ?? facts.hosts} hosts
                  </p>
                  <h3 className="mt-2 text-[18px] font-semibold tracking-tight text-foreground">
                    JSON, JSONC, and TOML generated from one registry.
                  </h3>
                  <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                    Zero accounts, zero telemetry, Sigstore-signed releases, local SQLite FTS5 search, Apache-2.0 open source.
                  </p>
                </div>

                <div className="relative rounded-xl border border-border/70 bg-[oklch(0.14_0.01_163)] p-4">
                  <div className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
                    <div className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 font-mono text-[11px] font-semibold text-emerald-300 shadow-[0_0_24px_-6px_rgba(16,185,129,0.5)]">
                      litespm.lock
                    </div>

                    <svg
                      viewBox="0 0 180 120"
                      className="h-28 w-full"
                      aria-hidden="true"
                      fill="none"
                    >
                      {[
                        { d: "M0 60 C70 60, 100 12, 180 12", cls: "" },
                        { d: "M0 60 C70 60, 100 36, 180 36", cls: "litespm-circuit-pulse-delay-1" },
                        { d: "M0 60 L180 60", cls: "litespm-circuit-pulse-delay-2" },
                        { d: "M0 60 C70 60, 100 84, 180 84", cls: "litespm-circuit-pulse-delay-3" },
                        { d: "M0 60 C70 60, 100 108, 180 108", cls: "litespm-circuit-pulse-delay-4" },
                      ].map((pathSpec, i) => (
                        <React.Fragment key={i}>
                          <path d={pathSpec.d} stroke="rgba(255,255,255,0.12)" strokeWidth="1.5" />
                          <path
                            d={pathSpec.d}
                            stroke="#34d399"
                            strokeWidth="2"
                            strokeLinecap="round"
                            className={`litespm-circuit-pulse ${pathSpec.cls}`}
                          />
                        </React.Fragment>
                      ))}
                    </svg>

                    <div className="flex flex-col gap-1.5 font-mono text-[10.5px]">
                      {[
                        { host: "Claude Code", fmt: "JSON" },
                        { host: "Codex", fmt: "TOML" },
                        { host: "OpenCode", fmt: "JSONC" },
                        { host: "Cursor", fmt: "JSON" },
                        { host: "Gemini CLI", fmt: "JSON" },
                      ].map((item) => (
                        <span
                          key={item.host}
                          className="inline-flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-zinc-200"
                        >
                          <span>{item.host}</span>
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                            {item.fmt}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </motion.article>
          </div>
        </div>
      </section>

      {/* --------------------- Band 5: One command, 50 hosts (SVG + Dual Marquee) --------------------- */}
      <section className="border-t border-border/60 py-16" aria-labelledby="agents-strip-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">
                / One command, {stats?.hosts ?? facts.hosts} MCP hosts
              </p>
              <h2 id="agents-strip-title" className="mt-1.5 text-[clamp(1.6rem,3vw,2.15rem)] font-semibold tracking-tight">
                Works with the AI agents you already use.
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMarqueePaused((p) => !p)}
                aria-pressed={marqueePaused}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
              >
                {marqueePaused ? <Play className="h-3.5 w-3.5 text-brand" /> : <Pause className="h-3.5 w-3.5 text-brand" />}
                {marqueePaused ? "Resume marquee" : "Pause marquee"}
              </button>
              <NavLink
                to="/agents"
                className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand hover:underline"
              >
                View all {stats?.hosts ?? facts.hosts} agents <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </NavLink>
            </div>
          </div>

          {/* Animated SVG connection lines (stroke-dashoffset / pathLength on viewport entry) */}
          <div className="mt-8 rounded-2xl border border-border/70 bg-card/70 p-5 sm:p-6">
            <div className="grid items-center gap-4 lg:grid-cols-[200px_1fr_260px] lg:gap-0">
              <div className="flex items-center justify-center rounded-xl border border-brand/40 bg-brand-soft/60 px-4 py-3 font-mono text-[13px] font-semibold text-brand shadow-xs">
                <Terminal className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
                litespm install
              </div>

              <svg
                viewBox="0 0 360 120"
                preserveAspectRatio="none"
                className="hidden h-[112px] w-full overflow-visible lg:block"
                aria-hidden="true"
              >
                {[
                  "M 0 60 C 120 60, 180 18, 360 18",
                  "M 0 60 C 120 60, 180 60, 360 60",
                  "M 0 60 C 120 60, 180 102, 360 102",
                ].map((d, idx) => (
                  <g key={d}>
                    <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" className="text-border/60" />
                    <motion.path
                      d={d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      className="text-emerald-500"
                      initial={{ pathLength: 0, opacity: 0.35 }}
                      whileInView={{ pathLength: 1, opacity: 1 }}
                      viewport={{ once: true, amount: 0.4 }}
                      transition={{ duration: 0.75, delay: idx * 0.14, ease: "easeOut" }}
                    />
                  </g>
                ))}
              </svg>

              <div className="space-y-2 font-mono text-[11.5px]">
                {[
                  { host: "Claude Code", path: "~/.claude.json", fmt: "JSON" },
                  { host: "OpenAI Codex", path: "~/.codex/config.toml", fmt: "TOML" },
                  { host: "Cursor", path: "~/.cursor/mcp.json", fmt: "JSON" },
                ].map((target) => (
                  <div
                    key={target.path}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-3 py-2"
                  >
                    <span className="truncate text-foreground/90">{target.path}</span>
                    <span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-semibold text-brand">
                      {target.fmt}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Accessible Dual-Row Host Marquee (pauses on hover, focus-within, button, and reduced-motion) */}
          <div
            role="region"
            className={cn("marquee mt-7 space-y-2.5 overflow-hidden py-1", marqueePaused && "marquee-paused")}
            aria-label={`${stats?.hosts ?? facts.hosts} published MCP host adapters`}
          >
            <div className="marquee-track gap-2.5">
              {[...MARQUEE_ROW_A, ...MARQUEE_ROW_A].map((host, idx) => (
                <NavLink
                  key={`a-${host.id}-${idx}`}
                  to={`/agent/${host.id}`}
                  aria-hidden={idx >= MARQUEE_ROW_A.length ? true : undefined}
                  tabIndex={idx >= MARQUEE_ROW_A.length ? -1 : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-xl border border-border/70 bg-card px-3.5 py-2 text-[13px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand",
                    idx >= MARQUEE_ROW_A.length && "marquee-dup",
                  )}
                >
                  <span>{host.name}</span>
                  {host.format && (
                    <span className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-muted-foreground">
                      {host.format}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
            <div className="marquee-track-reverse gap-2.5">
              {[...MARQUEE_ROW_B, ...MARQUEE_ROW_B].map((host, idx) => (
                <NavLink
                  key={`b-${host.id}-${idx}`}
                  to={`/agent/${host.id}`}
                  aria-hidden={idx >= MARQUEE_ROW_B.length ? true : undefined}
                  tabIndex={idx >= MARQUEE_ROW_B.length ? -1 : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-xl border border-border/70 bg-card px-3.5 py-2 text-[13px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand",
                    idx >= MARQUEE_ROW_B.length && "marquee-dup",
                  )}
                >
                  <span>{host.name}</span>
                  {host.format && (
                    <span className="rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[9.5px] uppercase text-muted-foreground">
                      {host.format}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ----------------------- P2: Security Moat & FAQ ----------------------- */}
      <section className="border-t border-border/60 py-14" aria-labelledby="security-moat-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-border/75 bg-card p-6">
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Pre-install static risk scanner
              </p>
              <h3 id="security-moat-title" className="mt-2 text-[17px] font-semibold tracking-tight text-foreground">
                Flags risky patterns before a single file is written.
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                Every install runs our Go static scanner offline — checking for hidden Unicode bidi characters, credential-exfiltration commands, and unpinned <code className="font-mono text-foreground">npx</code> invocations before asking you to approve.
              </p>
            </div>
            <div className="rounded-2xl border border-border/75 bg-card p-6">
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> Rug-pull tool fingerprinting
              </p>
              <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-foreground">
                SHA-256 fingerprints on every MCP server&apos;s <code className="font-mono text-[15px]">tools/list</code>.
              </h3>
              <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">
                If a remote or upstream MCP server silently mutates its tool descriptions or schemas after install, LiteSPM detects the digest drift so you can audit or roll back immediately.
              </p>
            </div>
          </div>

          <div className="mt-10 grid gap-3 sm:grid-cols-2">
            {[
              {
                q: "Does LiteSPM phone home or proxy my MCP traffic?",
                a: "No. Searches run against a local SQLite FTS5 index, there is zero telemetry, and MCP servers connect directly from your agent host using its own native config.",
              },
              {
                q: "What happens if I edit an agent config file manually later?",
                a: "Every install saves a pre-image SHA-256 backup. If you later edit that file, remove and restore detect the change and refuse to overwrite your edits unless forced.",
              },
              {
                q: "Why does the site say 50 released hosts and 52 on main?",
                a: "npm currently ships v0.6.0 (50 MCP hosts). Two additional host adapters are already implemented on main and included in the upcoming release.",
              },
              {
                q: "Do I need Node.js to run LiteSPM?",
                a: "No. npm/npx work if you already have Node 18+, or use the curl / PowerShell tabs in the hero for a standalone native binary with Sigstore verification.",
              },
            ].map((item) => (
              <details
                key={item.q}
                className="group rounded-xl border border-border/70 bg-card px-4 py-3 text-[13px] open:border-brand/40"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-semibold text-foreground">
                  <span>{item.q}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-150 group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="mt-2 leading-relaxed text-muted-foreground">{item.a}</p>
              </details>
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
              Install the CLI once, pick from {counts ? formatFull(counts.all) : formatFull(facts.listings)} indexed listings ({stats ? formatFull(stats.installable) : "55,113"} installable) across {stats?.hosts ?? facts.hosts} MCP hosts, and restore from a saved backup unless later edits block it.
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

const UNDO_SNAPSHOTS = [
  {
    id: "bak_9f4c2a",
    label: "bak_9f4c2a · Before Context7 MCP",
    when: "Just now",
    summary: "Reverted ~/.claude.json and ~/.codex/config.toml byte-for-byte with comments intact.",
  },
  {
    id: "bak_8e1b04",
    label: "bak_8e1b04 · Before GitHub MCP",
    when: "2h ago",
    summary: "Reverted ~/.claude.json and ~/.cursor/mcp.json byte-for-byte (verified no later edits).",
  },
] as const;

function UndoSnapshotDemo() {
  const [selectedId, setSelectedId] = React.useState<string>(UNDO_SNAPSHOTS[0].id);
  const active = UNDO_SNAPSHOTS.find((s) => s.id === selectedId) ?? UNDO_SNAPSHOTS[0];

  return (
    <div>
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <span className="font-mono text-[12px] text-zinc-200">
          litespm restore {active.id}
        </span>
        <span className="sha-badge-pulse rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
          SHA-256 matched
        </span>
      </div>
      <div className="mt-4 space-y-2.5">
        {UNDO_SNAPSHOTS.map((snap) => {
          const isSelected = snap.id === active.id;
          return (
            <button
              key={snap.id}
              type="button"
              onClick={() => setSelectedId(snap.id)}
              aria-pressed={isSelected}
              className={cn(
                "w-full cursor-pointer rounded-xl border p-3.5 text-left transition-colors",
                isSelected
                  ? "border-emerald-500/35 bg-emerald-500/10"
                  : "border-white/[0.08] bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.05]",
              )}
            >
              <div className="flex items-center justify-between">
                <span className={cn("font-mono text-[12px] font-semibold", isSelected ? "text-emerald-300" : "text-zinc-200")}>
                  {isSelected ? `${snap.id} · Selected for restore` : snap.label}
                </span>
                <span className={cn("font-mono text-[11px]", isSelected ? "text-emerald-300/80" : "text-zinc-400")}>
                  {snap.when}
                </span>
              </div>
              <p className={cn("mt-1 text-[12px]", isSelected ? "text-zinc-200" : "text-zinc-400")}>
                {snap.summary}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function cleanSkillSummary(summary?: string | null): string {
  if (!summary) return "";
  const trimmed = summary.trim();
  if (/^you\s+must\s+use\s+this\b/i.test(trimmed)) {
    const afterDash = trimmed.split(/\s+[—-]\s+/)[1];
    if (afterDash && afterDash.trim().length > 12) {
      return afterDash.trim().replace(/^./, (c) => c.toUpperCase());
    }
    return trimmed.replace(/^you\s+must\s+use\s+this\s+(?:before|when|for|to)\s+/i, "Use for ");
  }
  return trimmed;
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
        {items.map((hit, idx) => {
          const name = displayPackageName(hit.name);
          const initial = (name.replace(/^[^a-zA-Z0-9]+/, "").charAt(0) || "L").toUpperCase();
          const categoryLabel = hit.goal ? (GOAL_LABELS[hit.goal] ?? hit.category) : hit.category;
          const shortCategory = (categoryLabel.split("&")[0]?.trim() || hit.category || "Tools").toUpperCase();
          return (
            <motion.button
              key={hit.id}
              type="button"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, delay: Math.min(idx, 6) * 0.025, ease: "easeOut" }}
              onClick={() => navigate(`#/package/${encodeURIComponent(hit.linkKey)}`)}
              className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-border/75 bg-card p-5 pt-6 text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-150 hover:-translate-y-1 hover:border-brand/50 hover:shadow-[0_14px_30px_-14px_rgba(16,185,129,0.3)]"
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
                  {cleanSkillSummary(hit.summary) || `${hit.publisher.name} · ${categoryLabel}`}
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
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
