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
import { SyncHub } from "../sync-hub";
import { KindBadge, SectionHeading } from "../primitives";
import { PopularBundles } from "./bundles";

const HERO_TYPEWRITER_PHRASES = [
  "for every AI agent.",
  "for Claude Code.",
  "for Cursor.",
  "for Windsurf.",
  "for Gemini CLI.",
] as const;

function HeroTypewriterAccent() {
  const [phraseIdx, setPhraseIdx] = React.useState(0);
  const [text, setText] = React.useState<string>(HERO_TYPEWRITER_PHRASES[0]);
  const [deleting, setDeleting] = React.useState(false);

  React.useEffect(() => {
    const target = HERO_TYPEWRITER_PHRASES[phraseIdx];
    let delay = deleting ? 36 : 58;

    if (!deleting && text === target) {
      delay = 2200;
    } else if (deleting && text === "") {
      delay = 240;
    }

    const timer = setTimeout(() => {
      if (!deleting && text === target) {
        setDeleting(true);
      } else if (deleting && text === "") {
        setDeleting(false);
        setPhraseIdx((i) => (i + 1) % HERO_TYPEWRITER_PHRASES.length);
      } else if (deleting) {
        setText(target.slice(0, text.length - 1));
      } else {
        setText(target.slice(0, text.length + 1));
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [phraseIdx, text, deleting]);

  return (
    <span className="inline-flex items-baseline text-brand">
      <span>{text}</span>
      <span
        aria-hidden="true"
        className="cursor-blink ml-1 inline-block h-[0.82em] w-[3px] translate-y-[0.06em] rounded-full bg-brand"
      />
    </span>
  );
}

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
    step: "1. Detect apps",
    command: "litespm host detect",
    output: [
      "claude-code   ready",
      "cursor        ready",
      "codex         ready",
    ],
  },
  {
    id: "package",
    step: "2. Pick a tool",
    command: "litespm search \"read pdfs\"",
    output: [
      "pdf (Anthropic)          Skill",
      "docx (Anthropic)         Skill",
      "context7 (Upstash)       MCP",
    ],
  },
  {
    id: "review",
    step: "3. Install",
    command: "litespm install github --agent claude-code",
    output: [
      "Found github/github-mcp-server",
      "Added GitHub -> Claude Code",
      "Backup saved (run litespm undo anytime)",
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

    fetch("/data/precomputed/home-lists.json", opts)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<{ mcp?: CatalogListResponse; skill?: CatalogListResponse }>;
      })
      .then((pre) => {
        if (pre?.mcp?.items && pre?.skill?.items) {
          return [pre.mcp, pre.skill] as const;
        }
        throw new Error("Incomplete precomputed home lists");
      })
      .catch(() =>
        Promise.all([
          fetch("/api/litespm/list?sort=rank&kind=mcp&installable=1&pageSize=48&facets=0", opts).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json() as Promise<CatalogListResponse>;
          }),
          fetch("/api/litespm/list?sort=stars&kind=skill&installable=1&pageSize=60&facets=0", opts).then((r) => {
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json() as Promise<CatalogListResponse>;
          }),
        ]),
      )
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
        {/* Background: masked grid, soft spotlight, and Koyeb-style bottom fade */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="hero-grid absolute inset-0" />
          <div className="hero-spotlight absolute inset-0" />
          <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background to-transparent" />
        </div>

        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-10 sm:px-6 sm:py-12 lg:grid-cols-[1.06fr_0.94fr] lg:gap-12 lg:py-14">
          {/* Subtle Koyeb-inspired architectural corner crosshairs */}
          <span aria-hidden="true" className="pointer-events-none absolute left-4 top-4 hidden h-3 w-3 border-l border-t border-foreground/20 sm:block" />
          <span aria-hidden="true" className="pointer-events-none absolute right-4 top-4 hidden h-3 w-3 border-r border-t border-foreground/20 sm:block" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 hidden h-3 w-3 border-b border-l border-foreground/20 sm:block" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 right-4 hidden h-3 w-3 border-b border-r border-foreground/20 sm:block" />

          <div className="min-w-0">
            <p
              style={{ "--d": "40ms" } as React.CSSProperties}
              className="rise-block inline-flex max-w-full items-center gap-2 whitespace-nowrap rounded-full border border-brand/30 bg-brand-soft px-3 py-1 text-[12px] font-medium text-brand"
            >
              <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-brand opacity-70" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-brand" />
              </span>
              68k+ tools &amp; skills · 50+ AI apps
            </p>

            <h1
              style={{ "--d": "100ms" } as React.CSSProperties}
              className="rise-block mt-4 text-[clamp(2.2rem,4.7vw,3.65rem)] font-semibold leading-[1.04] tracking-[-0.04em] text-foreground"
            >
              One package manager{" "}
              <span className="block min-h-[1.08em]">
                <HeroTypewriterAccent />
              </span>
            </h1>

            <p
              style={{ "--d": "160ms" } as React.CSSProperties}
              className="rise-block mt-4 max-w-[50ch] text-[15.5px] leading-relaxed text-muted-foreground sm:text-[16.5px]"
            >
              Install MCP servers, skills, and plugins once.{" "}
              <strong className="font-medium text-foreground">Works across 50+ AI apps with automatic backup and undo.</strong>
            </p>

            {/* Primary Action: CLI install bar */}
            <div ref={installBarRef} className="mt-6 max-w-xl">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-0.5 text-[11.5px] font-medium">
                  <button
                    type="button"
                    aria-pressed={installMode === "npm"}
                    onClick={() => setInstallMode("npm")}
                    className={cn(
                      "min-h-[44px] min-w-[44px] rounded-md px-3 py-2 transition-colors sm:min-h-0 sm:min-w-0 sm:px-2.5 sm:py-0.5",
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
                      "min-h-[44px] min-w-[44px] rounded-md px-3 py-2 transition-colors sm:min-h-0 sm:min-w-0 sm:px-2.5 sm:py-0.5",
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
                      "min-h-[44px] min-w-[44px] rounded-md px-3 py-2 transition-colors sm:min-h-0 sm:min-w-0 sm:px-2.5 sm:py-0.5",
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
                      "min-h-[44px] min-w-[44px] rounded-md px-3 py-2 transition-colors sm:min-h-0 sm:min-w-0 sm:px-2.5 sm:py-0.5",
                      installMode === "powershell"
                        ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    ps1
                  </button>
                </div>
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
            </div>

            <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Button
                size="lg"
                className="btn-shine litespm-keycap h-11 w-full rounded-xl bg-brand px-5 text-[14px] font-semibold text-brand-foreground hover:bg-brand/90 sm:w-auto"
                onClick={() => navigate(exploreHash({ installable: "1" }, "all"))}
              >
                Browse marketplace <ArrowRight className="h-4 w-4" />
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="h-11 w-full rounded-xl px-5 text-[14px] sm:w-auto"
                onClick={() => navigate("/bundles")}
              >
                Starter bundles
              </Button>
            </div>

            <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border/50 pt-4 text-[12.5px] text-muted-foreground sm:flex sm:flex-wrap sm:items-center">
              <span>Local-first</span>
              <span className="sm:before:mr-4 sm:before:text-muted-foreground/60 sm:before:content-['·']">No account required</span>
              <span className="sm:before:mr-4 sm:before:text-muted-foreground/60 sm:before:content-['·']">Free &amp; open source</span>
              <span className="sm:before:mr-4 sm:before:text-muted-foreground/60 sm:before:content-['·']">Automatic backup &amp; undo</span>
            </div>
          </div>

          <div className="relative min-w-0">
            {/* Subtle GPU-only radial spotlight drift behind TerminalHero */}
            <div
              aria-hidden="true"
              className="terminal-spotlight-drift pointer-events-none absolute -inset-8 -z-10 rounded-full bg-[radial-gradient(circle_at_50%_45%,rgba(16,185,129,0.22),transparent_68%)] blur-2xl"
            />

            <div className="relative">
              <div className="glow-frame shadow-[0_30px_90px_-30px_rgba(16,185,129,0.35)]">
                <TerminalHero
                  framed
                  activeHost={heroHost}
                  activePreset={activeHeroPreset}
                  interrupted={heroInterrupted}
                  hostsCount={stats?.hosts ?? facts.hosts}
                  hostsLabel="Works with 50+ AI apps"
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
        <div className="mx-auto max-w-6xl min-w-0 px-4 sm:px-6">
          <div className="flex min-w-0 flex-col gap-6 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 max-w-[56ch]">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-400">
                How it works
              </p>
              <h2
                id="showcase-title"
                className="mt-2 text-[clamp(1.85rem,3.6vw,2.65rem)] font-semibold leading-[1.08] tracking-[-0.035em] text-white"
              >
                Install once. Every AI app stays in sync.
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
                      Every agent detected automatically.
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
                      Every install saves a backup first so you can undo any change in one command without touching your other settings.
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

              {/* Right: Crisp visual UI / animated SVG SyncHub / diff / backup preview card */}
              <div
                className={cn(
                  "min-h-[348px] rounded-2xl border border-white/10 bg-[#0f1513] shadow-[0_24px_70px_-24px_rgba(16,185,129,0.28)] flex flex-col justify-between",
                  showcaseTab === "connect" ? "p-2" : "p-5",
                )}
              >
                {showcaseTab === "connect" && <SyncHub />}

                {showcaseTab === "preview" && (
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                      <span className="font-mono text-[12px] text-zinc-300">
                        Claude Code settings{" "}
                        <span className="text-zinc-500">
                          {showcaseApplied ? "· saved" : "· preview"}
                        </span>
                      </span>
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
                          Preview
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
                            Backup saved (undo anytime)
                          </span>
                          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                            ✓ Saved
                          </span>
                        </>
                      ) : (
                        <>
                          <span>Preview only — no files changed</span>
                          <span className="font-mono text-amber-300">Click Apply to see saved state</span>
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
            <h2 id="explore-title" className="text-[26px] font-semibold tracking-tight sm:text-[30px]">
              Explore the catalog
            </h2>
            <p className="mt-1 max-w-[64ch] text-[13.5px] text-muted-foreground">
              Popular MCP servers, agent skills, and starter bundles ready to install in one command.
            </p>
          </div>
          <Button variant="outline" className="rounded-xl text-[13px] font-medium" onClick={() => navigate(exploreHash({ installable: "1" }))}>
            Browse marketplace <ArrowRight className="h-3.5 w-3.5" />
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
              <div className="space-y-10">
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
                <p className="text-[12.5px] text-muted-foreground">Pick a category to filter the marketplace by what you&apos;re building.</p>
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
              <p className="text-[12.5px] text-muted-foreground">Most popular MCP servers and skills right now.</p>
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

      {/* ----------------------- Band 4: Built to stay out of your way ----------------------- */}
      <section className="border-t border-border/60 bg-muted/15 py-16" aria-labelledby="compare-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-[58ch]">
              <h2 id="compare-title" className="text-[clamp(1.6rem,3vw,2.15rem)] font-semibold tracking-tight">
                Built to stay out of your way.
              </h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">
                Local-first, reversible, and checked before anything touches your setup.
              </p>
            </div>
            <NavLink
              to="/docs/security"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand hover:underline"
            >
              Read security docs <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </NavLink>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-3">
            <div className="rounded-2xl border border-border/75 bg-card p-6">
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Checked before install
              </p>
              <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-foreground">
                Warns you before adding risky tools.
              </h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                LiteSPM checks packages offline for suspicious commands or unexpected changes after install, and lets you review before continuing.
              </p>
            </div>
            <div className="rounded-2xl border border-border/75 bg-card p-6">
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Automatic backups
              </p>
              <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-foreground">
                Undo any install in one command.
              </h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                Every install saves a backup first while keeping your custom settings untouched. Run <code className="font-mono text-foreground/90">litespm undo</code> anytime to revert.
              </p>
            </div>
            <div className="rounded-2xl border border-border/75 bg-card p-6">
              <p className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-brand">
                <Cable className="h-3.5 w-3.5" aria-hidden="true" /> 100% local &amp; open source
              </p>
              <h3 className="mt-2 text-[17px] font-semibold tracking-tight text-foreground">
                No account, no cloud proxy.
              </h3>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                Tools connect directly from your AI app. Everything stays on your machine with zero telemetry.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* --------------------- Band 5: Supported AI apps (Dual Marquee) --------------------- */}
      <section className="border-t border-border/60 py-14" aria-labelledby="agents-strip-title">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="agents-strip-title" className="text-[clamp(1.5rem,2.8vw,2rem)] font-semibold tracking-tight">
                Works with 50+ AI apps.
              </h2>
              <p className="mt-1 text-[13.5px] text-muted-foreground">
                Claude Code, Cursor, Codex, Gemini CLI, Zed, Windsurf, and more.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMarqueePaused((p) => !p)}
                aria-pressed={marqueePaused}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2.5 py-1.5 text-[12px] font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
              >
                {marqueePaused ? <Play className="h-3.5 w-3.5 text-brand" /> : <Pause className="h-3.5 w-3.5 text-brand" />}
                {marqueePaused ? "Resume" : "Pause"}
              </button>
              <NavLink
                to="/agents"
                className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-brand hover:underline"
              >
                View all apps <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </NavLink>
            </div>
          </div>

          {/* Accessible Dual-Row Host Marquee */}
          <div
            role="region"
            className={cn("marquee mt-7 space-y-2.5 overflow-hidden py-1", marqueePaused && "marquee-paused")}
            aria-label="Supported AI apps"
          >
            <div className="marquee-track gap-2.5">
              {[...MARQUEE_ROW_A, ...MARQUEE_ROW_A].map((host, idx) => (
                <NavLink
                  key={`a-${host.id}-${idx}`}
                  to={`/agent/${host.id}`}
                  aria-hidden={idx >= MARQUEE_ROW_A.length ? true : undefined}
                  tabIndex={idx >= MARQUEE_ROW_A.length ? -1 : undefined}
                  className={cn(
                    "inline-flex shrink-0 items-center rounded-xl border border-border/70 bg-card px-3.5 py-2 text-[13px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand",
                    idx >= MARQUEE_ROW_A.length && "marquee-dup",
                  )}
                >
                  <span>{host.name.replace(/\s*\([^)]*\)\s*$/, "")}</span>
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
                    "inline-flex shrink-0 items-center rounded-xl border border-border/70 bg-card px-3.5 py-2 text-[13px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand",
                    idx >= MARQUEE_ROW_B.length && "marquee-dup",
                  )}
                >
                  <span>{host.name.replace(/\s*\([^)]*\)\s*$/, "")}</span>
                </NavLink>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ----------------------- FAQ ----------------------- */}
      <section className="border-t border-border/60 py-14" aria-label="Frequently asked questions">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <h2 className="text-[20px] font-semibold tracking-tight">Common questions</h2>
          <div className="mt-5 grid items-start gap-3 sm:grid-cols-2">
            {[
              {
                q: "Does LiteSPM track usage or proxy my traffic?",
                a: "No. Everything runs locally on your machine with zero telemetry. Your AI apps connect directly to your installed tools.",
              },
              {
                q: "What happens if I edit my settings manually later?",
                a: "LiteSPM detects manual edits and won't overwrite your changes when you remove or undo a tool.",
              },
              {
                q: "Which AI apps are supported?",
                a: "Over 50 AI coding apps including Claude Code, Cursor, Codex, Gemini CLI, OpenCode, Cline, Zed, and GitHub Copilot.",
              },
              {
                q: "Do I need Node.js to run LiteSPM?",
                a: "No. You can install with npm if you already have Node, or use the curl or PowerShell command for a standalone binary.",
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
            <h2 className="text-[24px] font-semibold tracking-tight sm:text-[27px]">
              Install your first tool in 10 seconds.
            </h2>
            <p className="mt-1.5 max-w-[54ch] text-[13.5px] text-muted-foreground">
              Free, open source, and works with 50+ AI apps out of the box.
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
    id: "backup-2",
    label: "Before Context7",
    when: "Just now",
    summary: "Restored Claude Code and Codex settings with your custom changes intact.",
  },
  {
    id: "backup-1",
    label: "Before GitHub",
    when: "2h ago",
    summary: "Restored Claude Code and Cursor settings cleanly.",
  },
] as const;

function UndoSnapshotDemo() {
  const [selectedId, setSelectedId] = React.useState<string>(UNDO_SNAPSHOTS[0].id);
  const active = UNDO_SNAPSHOTS.find((s) => s.id === selectedId) ?? UNDO_SNAPSHOTS[0];

  return (
    <div>
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <span className="font-mono text-[12px] text-zinc-200">
          litespm undo
        </span>
        <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
          Backup ready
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
  let trimmed = summary.trim();
  if (/^you\s+must\s+use\s+this\b/i.test(trimmed)) {
    const afterDash = trimmed.split(/\s+[—-]\s+/)[1];
    if (afterDash && afterDash.trim().length > 12) {
      trimmed = afterDash.trim().replace(/^./, (c) => c.toUpperCase());
    } else {
      trimmed = trimmed.replace(/^you\s+must\s+use\s+this\s+(?:before|when|for|to)\s+/i, "Use for ");
    }
  }
  // Clean up mid-word truncated ellipses from catalog snippets (e.g. "other sta…" -> "other…")
  if (trimmed.endsWith("…") || trimmed.endsWith("...")) {
    const stripped = trimmed.replace(/(?:…|\.\.\.)$/, "").trimEnd();
    const cleanWords = stripped.replace(/\s+[a-zA-Z0-9_-]{1,5}$/, "").replace(/[,;:\-–—]+$/, "").trimEnd();
    if (cleanWords.length > 24) return `${cleanWords}…`;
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
          const categoryLabel = hit.goal && hit.goal !== "other" ? (GOAL_LABELS[hit.goal] ?? hit.category) : hit.category;
          const rawCat = (categoryLabel.split("&")[0]?.trim() || hit.category || "").toUpperCase();
          const showExtraCategory = rawCat !== "" && rawCat !== "OTHER" && rawCat !== "TOOLS";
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
                  <KindBadge kind={hit.kind} />
                  {showExtraCategory && (
                    <span className="truncate rounded-full border border-border/80 bg-muted/30 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                      {rawCat}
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
