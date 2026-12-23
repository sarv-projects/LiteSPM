"use client";

import * as React from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  Copy,
  Info,
  Layers,
  Loader2,
  Terminal,
  Wrench,
} from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { displayPackageName } from "@/lib/litespm/format";
import { useApp } from "@/lib/litespm/router";
import { shellArg } from "@/lib/litespm/shell";
import type { BundleData, BundleDifficulty, BundlesResponse } from "@/lib/litespm/types";
import { KindBadge } from "../primitives";
import { NavLink } from "../nav-link";
import { TargetAgentPicker } from "../target-agent-picker";

type BundleTypeFilter = "all" | "mcp" | "skills";

const DIFFICULTY_STYLE: Record<BundleDifficulty, string> = {
  Beginner: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  Intermediate: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400",
  Advanced: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400",
};

const DIFFICULTIES: BundleDifficulty[] = ["Beginner", "Intermediate", "Advanced"];

/** "" means no `--agent` flag: the CLI then asks which detected agent to use. */
const ANY_AGENT = { id: "", name: "Any agent (CLI asks)" };

/** Turn reverse-DNS registry namespaces (com.vercel, com.figma.mcp, app.linear) into clean publisher names. */
function cleanPublisherName(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "gallery.a1") return "a1.gallery";
  if (trimmed.includes(".")) {
    const parts = trimmed
      .split(".")
      .filter((p) => p && !["com", "io", "dev", "app", "org", "net", "so", "mcp"].includes(p.toLowerCase()));
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return trimmed;
}

export function DifficultyPill({ level }: { level: BundleDifficulty }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.08em]",
        DIFFICULTY_STYLE[level],
      )}
    >
      {level}
    </span>
  );
}

/** One bundle: difficulty, item chips, type selector, target agent, and a single-command install bar. */
export function BundleCard({
  bundle,
  agents,
  compact = false,
  index = 0,
}: {
  bundle: BundleData;
  agents: Array<{ id: string; name: string }>;
  compact?: boolean;
  index?: number;
}) {
  const selectedAgent = useApp((s) => s.selectedAgent);
  const [agent, setAgent] = React.useState(() => selectedAgent ?? "");
  React.useEffect(() => {
    if (selectedAgent) setAgent(selectedAgent);
  }, [selectedAgent]);

  const [typeFilter, setTypeFilter] = React.useState<BundleTypeFilter>("all");
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(
    () => new Set(bundle.items.map((i) => i.id)),
  );
  const [copiedInstall, setCopiedInstall] = React.useState(false);
  const [copiedSubset, setCopiedSubset] = React.useState(false);
  const [detailsOpen, setDetailsOpen] = React.useState(false);

  const targets = React.useMemo(() => [ANY_AGENT, ...agents], [agents]);

  const mcpCount = React.useMemo(
    () => bundle.items.filter((i) => i.kind === "mcp").length,
    [bundle.items],
  );
  const skillCount = React.useMemo(
    () => bundle.items.filter((i) => i.kind === "skill").length,
    [bundle.items],
  );
  const hasMultipleTypes = mcpCount > 0 && skillCount > 0;

  const filteredItems = React.useMemo(() => {
    if (typeFilter === "mcp") return bundle.items.filter((i) => i.kind === "mcp");
    if (typeFilter === "skills") return bundle.items.filter((i) => i.kind === "skill");
    return bundle.items;
  }, [bundle.items, typeFilter]);

  // Single-command bundle install (matches Go CLI `litespm install <bundle-id> [--only mcp|skills] [--agent <id>]`)
  const singleCommand = React.useMemo(() => {
    const parts = ["litespm", "install", shellArg(bundle.id)];
    if (typeFilter === "mcp") parts.push("--only", "mcp");
    else if (typeFilter === "skills") parts.push("--only", "skills");
    if (agent) parts.push("--agent", shellArg(agent));
    return parts.join(" ");
  }, [bundle.id, typeFilter, agent]);

  // Custom subset commands (used only inside Details modal if user unchecks individual items)
  const installable = bundle.items.filter((item) => item.installable && selectedIds.has(item.id));
  const isFullSubset = selectedIds.size === bundle.items.length;
  const forAgent = agent ? installable.filter((item) => item.hostIds.includes(agent)) : installable;
  const skipped = installable.length - forAgent.length;
  const subsetCommands = forAgent
    .map((item) => `litespm install ${shellArg(item.id)}${agent ? ` --agent ${shellArg(agent)}` : ""}`)
    .join("\n");

  const copySingleCommand = () => {
    if (!singleCommand) return;
    navigator.clipboard
      ?.writeText(singleCommand)
      .then(() => {
        setCopiedInstall(true);
        window.setTimeout(() => setCopiedInstall(false), 1600);
      })
      .catch(() => {});
  };

  const copySubset = () => {
    if (!subsetCommands) return;
    navigator.clipboard
      ?.writeText(subsetCommands)
      .then(() => {
        setCopiedSubset(true);
        window.setTimeout(() => setCopiedSubset(false), 1600);
      })
      .catch(() => {});
  };

  const maxPreview = compact ? 4 : 6;
  const visibleItems = filteredItems.slice(0, maxPreview);
  const remainingCount = filteredItems.length - maxPreview;

  return (
    <>
      <motion.article
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.24, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
        className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/75 bg-card p-5 pt-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:border-brand/45 hover:shadow-[0_18px_38px_-20px_rgba(16,185,129,0.28)]"
        aria-labelledby={`bundle-${bundle.id}`}
      >
        {/* Subtle double-dotted top accent matching landing cards */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-2 h-[5px] border-y border-dotted border-border/75"
        />

        <div className="flex items-start justify-between gap-3">
          <button
            id={`bundle-${bundle.id}`}
            type="button"
            onClick={() => setDetailsOpen(true)}
            className="text-left text-[16px] font-semibold tracking-tight text-foreground transition-colors hover:text-brand focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand"
            title="Inspect bundle workflow and included tools"
          >
            {bundle.title}
          </button>
          <DifficultyPill level={bundle.difficulty} />
        </div>

        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground/85">
          <span>For: {bundle.audience}</span>
          <span aria-hidden="true">·</span>
          <span className="text-brand">
            {mcpCount > 0 && skillCount > 0
              ? `${mcpCount} MCP · ${skillCount} Skills`
              : mcpCount > 0
                ? `${mcpCount} MCP servers`
                : `${skillCount} Skills`}
          </span>
        </p>

        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{bundle.blurb}</p>

        <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={`Items in ${bundle.title}`}>
          {visibleItems.map((item) => {
            const pub = cleanPublisherName(item.publisher);
            return (
              <li key={item.id}>
                <NavLink
                  to={`/package/${encodeURIComponent(item.linkKey)}`}
                  title={`${item.name}${pub ? ` by ${pub}` : ""}: ${item.summary}`}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border/70 bg-background px-2 py-1 text-[12px] font-medium transition-colors hover:border-brand/50 hover:text-brand"
                >
                  <KindBadge kind={item.kind} />
                  <span className="truncate">{displayPackageName(item.name)}</span>
                  {pub && !compact && (
                    <span className="hidden truncate text-[10.5px] font-normal text-muted-foreground sm:inline">
                      {pub}
                    </span>
                  )}
                </NavLink>
              </li>
            );
          })}
          {remainingCount > 0 && (
            <li>
              <button
                type="button"
                onClick={() => setDetailsOpen(true)}
                title={`View all ${filteredItems.length} included tools`}
                className="inline-flex items-center gap-1 rounded-lg border border-border/70 bg-muted/40 px-2 py-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:border-brand/50 hover:text-brand"
              >
                +{remainingCount} more →
              </button>
            </li>
          )}
        </ul>

        <div className="mt-auto pt-4 space-y-2.5 border-t border-border/45">
          {/* Type filter pills (All / MCP only / Skills only) when bundle mixes both */}
          {hasMultipleTypes && (
            <div
              className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/35 p-0.5 text-[11px] font-medium"
              role="group"
              aria-label={`Filter ${bundle.title} install command by type`}
            >
              {(
                [
                  { id: "all", label: `All (${bundle.items.length})` },
                  { id: "mcp", label: `MCP (${mcpCount})` },
                  { id: "skills", label: `Skills (${skillCount})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={typeFilter === opt.id}
                  onClick={() => setTypeFilter(opt.id)}
                  className={cn(
                    "rounded-md px-2 py-0.5 transition-colors",
                    typeFilter === opt.id
                      ? "bg-brand text-brand-foreground font-semibold shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {/* Single-command dark terminal bar */}
          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#090d0c] px-3 py-2 font-mono text-[11.5px] text-zinc-100 shadow-inner">
            <div className="flex min-w-0 items-center gap-2 overflow-x-auto no-scrollbar">
              <span className="select-none font-bold text-emerald-400" aria-hidden="true">
                ❯
              </span>
              <code className="whitespace-nowrap text-zinc-100">{singleCommand}</code>
            </div>
            <button
              type="button"
              onClick={copySingleCommand}
              aria-label={copiedInstall ? "Copied command" : `Copy command: ${singleCommand}`}
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors",
                copiedInstall
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-white/[0.08] text-zinc-200 hover:bg-emerald-500 hover:text-zinc-950",
              )}
            >
              {copiedInstall ? (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                  Copy
                </>
              )}
            </button>
          </div>

          {/* Agent picker + single clean View details button */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TargetAgentPicker targets={targets} value={agent} onChange={setAgent} kindLabel="agents" />
            <button
              type="button"
              onClick={() => setDetailsOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/70 bg-background px-3 text-[11.5px] font-medium text-muted-foreground transition-colors hover:border-brand/50 hover:text-foreground"
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
              View details
            </button>
            <span className="sr-only" role="status">
              {copiedInstall ? "Bundle command copied" : copiedSubset ? "Custom commands copied" : ""}
            </span>
          </div>

          {skipped > 0 && (
            <p className="text-[11.5px] text-muted-foreground">
              {skipped} item{skipped === 1 ? "" : "s"} skipped for this app.
            </p>
          )}
        </div>
      </motion.article>

      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto overflow-x-hidden">
          <DialogHeader className="min-w-0">
            <div className="flex min-w-0 items-center justify-between gap-3 pr-6">
              <DialogTitle className="min-w-0 truncate text-[18px] font-bold tracking-tight">
                {bundle.title}
              </DialogTitle>
              <DifficultyPill level={bundle.difficulty} />
            </div>
            <DialogDescription className="mt-1 text-[13px] text-muted-foreground">
              For: {bundle.audience}
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-4 pt-2">
            <p className="text-[13.5px] leading-relaxed text-foreground/90">{bundle.blurb}</p>

            {/* Single-command quick install block inside Details modal */}
            <div className="rounded-xl border border-emerald-500/25 bg-[#090d0c] p-3.5 text-zinc-100">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-medium text-emerald-300">
                  <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  One-command install
                </span>
                {hasMultipleTypes && (
                  <div className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] p-0.5 text-[10.5px]">
                    {(
                      [
                        { id: "all", label: "All" },
                        { id: "mcp", label: "MCP only" },
                        { id: "skills", label: "Skills only" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTypeFilter(opt.id)}
                        className={cn(
                          "rounded px-2 py-0.5 font-mono transition-colors",
                          typeFilter === opt.id
                            ? "bg-emerald-500 text-zinc-950 font-semibold"
                            : "text-zinc-400 hover:text-zinc-100",
                        )}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 font-mono text-[12px]">
                <code className="overflow-x-auto whitespace-nowrap text-zinc-100">
                  <span className="mr-2 select-none text-emerald-400">❯</span>
                  {singleCommand}
                </code>
                <button
                  type="button"
                  onClick={copySingleCommand}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-emerald-400"
                >
                  {copiedInstall ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedInstall ? "Copied" : "Copy"}
                </button>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3.5 text-[12px]">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Wrench className="h-3.5 w-3.5 text-brand" /> Prerequisites &amp; Environment
              </div>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                <li>
                  LiteSPM CLI: standalone native binary for macOS, Linux, or Windows, or via{" "}
                  <code className="font-mono text-foreground">npm install -g litespm</code>.
                </li>
                <li>
                  Common secrets: <code className="font-mono text-foreground">GITHUB_TOKEN</code> for
                  GitHub repos, plus service API tokens for external database or monitoring tools.
                </li>
              </ul>
            </div>

            <div>
              <h4 className="mb-2 flex items-center justify-between text-[13px] font-semibold text-foreground">
                <span>
                  Included Capabilities ({selectedIds.size}/{bundle.items.length} selected)
                </span>
                <span className="text-[11.5px] font-normal text-muted-foreground">
                  {isFullSubset ? "Full bundle" : "Custom subset"}
                </span>
              </h4>
              <ul className="space-y-2">
                {bundle.items.map((item) => {
                  const checked = selectedIds.has(item.id);
                  const pub = cleanPublisherName(item.publisher);
                  return (
                    <li
                      key={item.id}
                      className={cn(
                        "flex flex-col gap-1 rounded-xl border p-3 text-[12.5px] transition-colors",
                        checked ? "border-border/60 bg-card" : "border-border/40 bg-muted/20 opacity-60",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <label className="flex min-w-0 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.id)) next.delete(item.id);
                                else next.add(item.id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 rounded border-border accent-brand"
                          />
                          <KindBadge kind={item.kind} />
                          <span className="truncate font-semibold text-foreground">
                            {displayPackageName(item.name)}
                          </span>
                          {pub && (
                            <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {pub}
                            </span>
                          )}
                        </label>
                        <NavLink
                          to={`/package/${encodeURIComponent(item.linkKey)}`}
                          className="shrink-0 text-[11.5px] font-medium text-brand hover:underline"
                        >
                          View package →
                        </NavLink>
                      </div>
                      {item.summary && (
                        <p className="line-clamp-2 pl-6 text-[11.5px] leading-relaxed text-muted-foreground">
                          {item.summary}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {!isFullSubset && subsetCommands && (
                <div className="mt-3 rounded-xl border border-brand/30 bg-brand-soft/30 p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-[11.5px] font-medium text-foreground">
                      Custom subset ({forAgent.length} command{forAgent.length === 1 ? "" : "s"}):
                    </p>
                    <button
                      type="button"
                      onClick={copySubset}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand hover:underline"
                    >
                      {copiedSubset ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedSubset ? "Copied" : "Copy subset"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-lg bg-card p-2.5 font-mono text-[11px] text-foreground">
                    {subsetCommands}
                  </pre>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
              <TargetAgentPicker targets={targets} value={agent} onChange={setAgent} kindLabel="agents" />
              <button
                type="button"
                onClick={isFullSubset ? copySingleCommand : copySubset}
                disabled={isFullSubset ? !singleCommand : !subsetCommands}
                className="inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-brand px-3.5 text-[12px] font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {(isFullSubset ? copiedInstall : copiedSubset) ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {isFullSubset
                  ? copiedInstall
                    ? "Copied!"
                    : "Copy single command"
                  : copiedSubset
                    ? "Copied!"
                    : `Copy ${forAgent.length} subset commands`}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

let BUNDLES_CACHE: BundlesResponse | null = null;

export function useBundles(initial?: BundlesResponse): {
  data: BundlesResponse | null;
  error: boolean;
  timedOut: boolean;
  retry: () => void;
} {
  const [data, setData] = React.useState<BundlesResponse | null>(initial ?? BUNDLES_CACHE);
  const [error, setError] = React.useState(false);
  const [timedOut, setTimedOut] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const retry = React.useCallback(() => {
    setError(false);
    setTimedOut(false);
    setAttempt((n) => n + 1);
  }, []);
  React.useEffect(() => {
    if (initial || (BUNDLES_CACHE && attempt === 0)) return;
    const controller = new AbortController();
    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, 10000);
    fetch("/api/litespm/bundles", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((response: BundlesResponse) => {
        BUNDLES_CACHE = response;
        setData(response);
        setError(false);
        setTimedOut(false);
      })
      .catch((err) => {
        if (didTimeout) {
          setTimedOut(true);
          setError(true);
        } else if (err?.name !== "AbortError") {
          setError(true);
        }
      })
      .finally(() => window.clearTimeout(timeoutId));
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [initial, attempt]);
  return { data, error, timedOut, retry };
}

export function BundlesView({ initial }: { initial?: BundlesResponse } = {}) {
  const { data, error, timedOut, retry } = useBundles(initial);
  const [level, setLevel] = React.useState<BundleDifficulty | "all">("all");

  const shown = data?.bundles.filter((b) => level === "all" || b.difficulty === level) ?? [];

  return (
    <div className="flex flex-col">
      {/* Subtle architectural hero header */}
      <section className="relative overflow-hidden border-b border-border/60">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="hero-grid absolute inset-0 opacity-75" />
          <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-background to-transparent" />
        </div>
        <div className="relative mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-12">
          <div className="max-w-[66ch]">
            <p className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand-soft px-3 py-1 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-brand">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              {data ? `${data.bundles.length} curated stacks · One-command install` : "Curated stacks"}
            </p>
            <h1 className="mt-3 text-[clamp(1.95rem,4vw,2.85rem)] font-semibold leading-[1.05] tracking-[-0.04em] text-foreground">
              Curated Tool Stacks.
            </h1>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              Install an entire stack of MCP servers and agent skills in{" "}
              <strong className="font-medium text-foreground">one command</strong> — or filter any bundle to{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">
                --only mcp
              </code>{" "}
              or{" "}
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground">
                --only skills
              </code>
              .
            </p>
          </div>

          <div
            className="mt-6 inline-flex flex-wrap items-center gap-1 rounded-xl border border-border/70 bg-card/80 p-1 backdrop-blur-sm"
            role="group"
            aria-label="Filter by difficulty"
          >
            {(["all", ...DIFFICULTIES] as const).map((value) => {
              const active = level === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setLevel(value)}
                  className={cn(
                    "relative rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors",
                    active ? "text-brand-foreground font-semibold" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="bundles-difficulty-pill"
                      transition={{ type: "spring", stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-brand shadow-xs"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{value === "all" ? "All levels" : value}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        {error && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card p-5 text-[13.5px] text-muted-foreground">
            <span>
              {timedOut
                ? "Loading bundles timed out after 10 seconds."
                : "Bundles could not be loaded right now."}
            </span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={retry}
                className="rounded-lg bg-brand px-3 py-1.5 text-[12px] font-semibold text-brand-foreground hover:opacity-90"
              >
                Retry
              </button>
              <NavLink to="/marketplace?installable=1" className="font-medium text-brand hover:underline">
                Browse installable catalog
              </NavLink>
            </div>
          </div>
        )}
        {!data && !error && (
          <div className="mt-16 flex items-center justify-center gap-2.5 text-[13.5px] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-brand" aria-hidden="true" /> Loading bundles
          </div>
        )}
        {data && (
          <div className="grid items-stretch gap-5 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((bundle, idx) => (
              <BundleCard key={bundle.id} bundle={bundle} agents={data.agents} index={idx} />
            ))}
          </div>
        )}
        {data && (
          <p className="mt-8 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            Looking for something else?{" "}
            <NavLink
              to="/marketplace?installable=1"
              className="inline-flex items-center gap-1 font-medium text-brand hover:underline"
            >
              Browse installable listings <ArrowRight className="h-3 w-3" aria-hidden="true" />
            </NavLink>
          </p>
        )}
      </div>
    </div>
  );
}

/** Home page teaser: the first three bundles, linking to the full page. */
export function PopularBundles({ embedded = false }: { embedded?: boolean }) {
  const { data, error, timedOut, retry } = useBundles();
  if (error) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card p-5 text-[13px] text-muted-foreground">
        <span>{timedOut ? "Loading bundles timed out." : "Could not load curated bundles."}</span>
        <button type="button" onClick={retry} className="font-medium text-brand hover:underline">
          Retry
        </button>
      </div>
    );
  }
  if (!data || data.bundles.length === 0) return null;
  if (embedded) {
    return (
      <div>
        <NavLink
          to="/bundles"
          className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand hover:underline"
        >
          All {data.bundles.length} bundles <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </NavLink>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {data.bundles.slice(0, 3).map((bundle, idx) => (
            <BundleCard key={bundle.id} bundle={bundle} agents={data.agents} compact index={idx} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6" aria-labelledby="bundles-title">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-[60ch]">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand">Bundles</p>
          <h2 id="bundles-title" className="mt-1 text-[26px] font-semibold tracking-tight sm:text-[30px]">
            Popular bundles
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-muted-foreground">
            Install an entire curated stack of MCP servers and skills in one command — with automatic backup and undo.
          </p>
        </div>
        <NavLink
          to="/bundles"
          className="inline-flex items-center gap-1 text-[13px] font-medium text-brand hover:underline"
        >
          All {data.bundles.length} bundles <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </NavLink>
      </div>
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {data.bundles.slice(0, 3).map((bundle, idx) => (
          <BundleCard key={bundle.id} bundle={bundle} agents={data.agents} compact index={idx} />
        ))}
      </div>
    </section>
  );
}
