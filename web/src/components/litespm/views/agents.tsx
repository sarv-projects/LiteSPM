"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  LayoutGrid,
  Rows3,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useApp, exploreHash } from "@/lib/litespm/router";
import { formatFull } from "@/lib/litespm/format";
import type { AgentRow, AgentStats } from "@/lib/litespm/types";
import { BrandMark } from "../brand-mark";
import { NavLink } from "../nav-link";

type AgentFilter = "all" | "configured" | "skills";

const FILTERS: { id: AgentFilter; label: string }[] = [
  { id: "all", label: "All profiles" },
  { id: "configured", label: "MCP setup" },
  { id: "skills", label: "Skills" },
];

const VIEW_STORAGE_KEY = "litespm:agents-view";

/** Grid is the default; the visitor's last choice sticks across visits. */
function initialGridView(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) !== "carousel";
  } catch {
    return true;
  }
}

export function AgentsView({
  initial,
}: {
  initial?: { agents: AgentRow[]; stats: AgentStats };
} = {}) {
  const navigate = useApp((s) => s.navigate);
  const [agents, setAgents] = React.useState<AgentRow[]>(initial?.agents ?? []);
  const [stats, setStats] = React.useState<AgentStats | null>(initial?.stats ?? null);
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<AgentFilter>("all");
  const [gridView, setGridView] = React.useState(true);
  const railRef = React.useRef<HTMLDivElement>(null);
  const [loading, setLoading] = React.useState(!initial);
  const [error, setError] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  const retry = React.useCallback(() => {
    setError(false);
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);

  React.useEffect(() => {
    setGridView(initialGridView());
  }, []);

  const toggleView = React.useCallback(() => {
    setGridView((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(VIEW_STORAGE_KEY, next ? "grid" : "carousel");
      } catch {
        /* private mode — the default still applies */
      }
      return next;
    });
  }, []);

  React.useEffect(() => {
    if (initial) return;
    setError(false);
    fetch("/api/litespm/agents")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: { agents: AgentRow[]; stats: AgentStats }) => {
        setAgents(data.agents ?? []);
        setStats(data.stats ?? null);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [initial, attempt]);

  const visible = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return agents.filter((agent) => {
      if (filter === "configured" && !agent.hostId) return false;
      if (filter === "skills" && !agent.skill) return false;
      if (!q) return true;
      return [agent.name, agent.slug, agent.summary, agent.interface, agent.profileType]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    });
  }, [agents, filter, query]);

  const scrollRail = (direction: -1 | 1) => {
    railRef.current?.scrollBy({
      left: direction * Math.max(300, railRef.current.clientWidth * 0.8),
      behavior: "smooth",
    });
  };

  return (
    <div className="flex flex-col">
      <AgentCardSprite />
      {/* Directory */}
      <section className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6" aria-labelledby="agent-directory-title">
        <div className="max-w-2xl">
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand">
            Supported AI apps
          </p>
          <h1 id="agent-directory-title" className="mt-2 text-[clamp(1.85rem,3.6vw,2.6rem)] font-semibold leading-[1.06] tracking-[-0.035em]">
            Works with 50+ AI apps.
          </h1>
          <p className="mt-2.5 text-[14.5px] leading-relaxed text-muted-foreground">
            Pick the coding app you use to see setup instructions and compatible tools.
          </p>
        </div>

        {/* Search + filters */}
        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
          <label className="relative flex h-10 flex-1 items-center gap-2 rounded-xl border border-border/80 bg-card px-3">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="sr-only">Search AI apps</span>
            <input
              type="search"
              id="agents-search-input"
              aria-label="Search AI apps"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search AI apps…"
              autoComplete="off"
              className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground/70 [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                className="rounded p-0.5 text-muted-foreground/60 hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </label>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar" role="group" aria-label="Filter apps">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={cn(
                  "shrink-0 rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium transition-colors",
                  filter === item.id
                    ? "border-brand/50 bg-brand-soft text-brand"
                    : "border-border/70 bg-card text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Compact logo + name grid */}
        {loading ? (
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4" aria-busy="true">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="h-[84px] animate-pulse rounded-xl border border-border/50 bg-muted/30" />
            ))}
          </div>
        ) : gridView ? (
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {visible.map((agent) => (
              <AgentCard key={agent.slug} agent={agent} />
            ))}
          </div>
        ) : (
          <div className="relative mt-6">
            <button
              type="button"
              aria-label="Scroll agents left"
              onClick={() => scrollRail(-1)}
              className="absolute -left-3 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-border/70 bg-background shadow-sm transition-colors hover:border-brand/40 hover:text-brand md:inline-flex"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <div
              ref={railRef}
              className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-3 no-scrollbar"
              tabIndex={0}
              role="region"
              aria-label="Scrollable agent profiles"
            >
              {visible.map((agent) => (
                <div
                  key={agent.slug}
                  className="w-[300px] shrink-0 snap-start sm:w-[320px]"
                >
                  <AgentCard agent={agent} />
                </div>
              ))}
            </div>
            <button
              type="button"
              aria-label="Scroll agents right"
              onClick={() => scrollRail(1)}
              className="absolute -right-3 top-1/2 z-10 hidden h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-border/70 bg-background shadow-sm transition-colors hover:border-brand/40 hover:text-brand md:inline-flex"
            >
              <ArrowRight className="h-4 w-4" />
            </button>
            <p
              className="mt-1 text-center font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground/70"
              aria-hidden="true"
            >
              <span className="inline-block h-px w-8 align-middle bg-border" /> Scroll or swipe to
              explore{" "}
              <span className="inline-block h-px w-8 align-middle bg-border" />
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="mt-6 rounded-2xl border border-dashed border-border/70 p-10 text-center" role="alert">
            <p className="text-[15px] font-medium">Could not load the agents directory.</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              The directory request failed temporarily. Your search and filter are preserved.
            </p>
            <Button className="mt-4" variant="outline" onClick={retry}>
              Try again
            </Button>
          </div>
        )}

        {!loading && !error && visible.length === 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-border/70 p-10 text-center" role="status">
            <p className="text-[15px] font-medium">No agents match “{query}”.</p>
            <p className="mt-1 text-[13px] text-muted-foreground">
              Try another name or a different filter.
            </p>
            <Button
              className="mt-4"
              variant="outline"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Show all agents
            </Button>
          </div>
        )}
      </section>

      {/* Bottom CTA */}
      <section className="border-t border-border/60">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-10 sm:px-6">
          <div>
            <p className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand">
              Make your agent yours
            </p>
            <h2 className="mt-1.5 text-[24px] font-semibold tracking-tight sm:text-[27px]">
              Start with a capability
            </h2>
            <p className="mt-1.5 max-w-[54ch] text-[13.5px] text-muted-foreground">
              Browse by the work you want done. Compare package details and follow the setup path
              for your agent.
            </p>
          </div>
          <Button className="h-10 rounded-xl px-4" onClick={() => navigate(exploreHash({}))}>
            Browse tools and skills <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------- hero panel ------------------------------- */

function AgentHeroPanel() {
  const navigate = useApp((s) => s.navigate);
  return (
    <div
      aria-label="One agent connected to skills and tools"
    >
      <div className="overflow-hidden rounded-2xl border border-border/70 bg-card shadow-[0_16px_48px_-24px_rgba(0,0,0,0.25)]">
        <div className="flex items-center justify-between border-b border-border/70 bg-muted/40 px-4 py-2.5">
          <span className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-rose-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/80" />
          </span>
          <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
            Your agent workspace
          </span>
          <span className="font-mono text-[10.5px] text-muted-foreground">01 / 03</span>
        </div>
        <div className="p-5">
          <button
            type="button"
            onClick={() => navigate("#/agent/claude-code")}
            className="flex w-full items-center gap-3 rounded-xl border border-border/70 bg-background p-3 text-left transition-colors hover:border-brand/40"
          >
            <BrandMark id="claude-code" name="Claude Code" size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold">
                One agent, more capabilities.
              </span>
              <span className="block truncate text-[12px] text-muted-foreground">
                Keep your setup in one place.
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
          <div className="mt-3 space-y-2">
            <button
              type="button"
              onClick={() => navigate(exploreHash({ q: "context7", kind: "mcp" }))}
              className="flex w-full items-center gap-3 rounded-xl border border-border/70 bg-background p-3 text-left transition-colors hover:border-brand/40"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/10 font-mono text-[11px] font-bold text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              >
                C7
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">Context7</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">
                  Documentation that stays current
                </span>
              </span>
              <span className="shrink-0 rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-amber-600 dark:text-amber-400">
                MCP
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigate(exploreHash({ q: "web design guidelines", kind: "skill" }))}
              className="flex w-full items-center gap-3 rounded-xl border border-border/70 bg-background p-3 text-left transition-colors hover:border-brand/40"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              >
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">Web design guidelines</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">
                  A sharper interface review
                </span>
              </span>
              <span className="shrink-0 rounded-md border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-emerald-600 dark:text-emerald-400">
                Skill
              </span>
            </button>
          </div>
          <p className="mt-4 text-center font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted-foreground">
            Discover <span className="text-brand">→</span> Choose agent{" "}
            <span className="text-brand">→</span> Set up
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/30 p-3.5">
        <span className="text-brand" aria-hidden="true">
          ↳
        </span>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">
          <span className="font-medium text-foreground">Less configuration hunting.</span> Find a
          path that fits your setup.
        </p>
      </div>
    </div>
  );
}

/* -------------------------------- agent card ------------------------------ */

/** "Terminal CLI (also IDE extensions…)" → "Terminal CLI". */
function shortInterface(value: string): string {
  const head = value.split(" (")[0].trim();
  return head.length > 0 ? head : value;
}

/** "https://code.claude.com/docs" → "code.claude.com". */
function websiteDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0];
  }
}

export function AgentCard({ agent }: { agent: AgentRow }) {
  const href = `/agent/${agent.pageId ?? agent.slug}`;
  const iface = agent.interface ? shortInterface(agent.interface) : null;

  return (
    <NavLink
      to={href}
      className="group flex min-w-0 items-center gap-3 rounded-xl border border-border/70 bg-card p-3.5 transition-all hover:border-brand/45 hover:shadow-[0_2px_12px_-6px_rgba(0,0,0,0.12)]"
    >
      <BrandMark id={agent.hostId ?? agent.slug} name={agent.name} size="sm" />
      <div className="min-w-0 flex-1">
        <h3 id={`agent-name-${agent.slug}`} className="truncate text-[14px] font-semibold tracking-tight group-hover:text-brand">
          {agent.name}
        </h3>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          {agent.hostId && (
            <span className="rounded-md border border-brand/25 bg-brand-soft/60 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-brand">
              MCP
            </span>
          )}
          {agent.skill && (
            <span className="rounded-md border border-border/70 bg-muted/50 px-1.5 py-0.2 font-mono text-[10px] font-medium text-muted-foreground">
              Skills
            </span>
          )}
          {!agent.hostId && !agent.skill && (
            <span className="text-[11px] text-muted-foreground">{iface || "AI coding app"}</span>
          )}
        </div>
      </div>
    </NavLink>
  );
}

/** Single shared SVG symbol sheet so 85+ AgentCards reuse icons via <use> instead of inlining ~600 duplicate SVGs. */
function AgentCardSprite() {
  return (
    <svg aria-hidden="true" className="hidden" width="0" height="0">
      <defs>
        <symbol id="ag-ext" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
        </symbol>
        <symbol id="ag-device" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8" /><path d="M10 19v-3.96 3.15" /><path d="M7 19h5" /><rect width="6" height="10" x="16" y="12" rx="2" />
        </symbol>
        <symbol id="ag-cable" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M17 21v-2a1 1 0 0 1-1-1v-1a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1a1 1 0 0 1-1 1" /><path d="M19 15V6.5a1 1 0 0 0-7 0v11a1 1 0 0 1-7 0V9" /><path d="M21 21v-2h-4" /><path d="M3 5h4V3" /><path d="M7 5a1 1 0 0 1 1 1v1a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a1 1 0 0 1 1-1V3" />
        </symbol>
        <symbol id="ag-sparkles" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
        </symbol>
        <symbol id="ag-shield" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" /><path d="m9 12 2 2 4-4" />
        </symbol>
        <symbol id="ag-book" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 7v14" /><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z" />
        </symbol>
        <symbol id="ag-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />
        </symbol>
        <symbol id="ag-arrow-right" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14" /><path d="m12 5 7 7-7 7" />
        </symbol>
      </defs>
    </svg>
  );
}

function SpriteIcon({ id, className }: { id: string; className?: string }) {
  return (
    <svg aria-hidden="true" className={className}>
      <use href={`#${id}`} />
    </svg>
  );
}

function Tag({
  icon,
  children,
  tone,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  tone?: "brand";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
        tone === "brand"
          ? "border-brand/30 bg-brand-soft text-brand"
          : "border-border/70 bg-muted/40 text-muted-foreground",
      )}
    >
      {icon}
      {children}
    </span>
  );
}

function CountCell({
  count,
  label,
  show,
  onClick,
}: {
  count: number;
  label: string;
  show: boolean;
  onClick: (e: React.MouseEvent) => void;
}) {
  if (!show) {
    return (
      <div className="flex flex-col items-center rounded-lg border border-dashed border-border/60 bg-muted/20 px-1 py-2 text-center">
        <span className="text-[13.5px] font-semibold tabular-nums text-muted-foreground">—</span>
        <span className="text-[10px] text-muted-foreground">{label}</span>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-[44px] flex-col items-center justify-center rounded-lg border border-border/60 bg-background px-1 py-2 text-center transition-colors hover:border-brand/40"
    >
      <span className="text-[13.5px] font-semibold tabular-nums">{formatFull(count)}</span>
      <span className="text-[10px] text-muted-foreground">{label}</span>
    </button>
  );
}
