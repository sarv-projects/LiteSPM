"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Cable,
  CheckCircle2,
  ChevronDown,
  Code2,
  ExternalLink,
  FileCode,
  FolderTree,
  GitBranch,
  GitCommit,
  GitCompareArrows,
  Github,
  Globe,
  HelpCircle,
  Key,
  Layers,
  Lock,
  Package as PackageIcon,
  Play,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApp, exploreHash } from "@/lib/litespm/router";
import { recordView, useWatchlist } from "@/lib/litespm/hooks";
import { shellArg } from "@/lib/litespm/shell";
import {
  displayPackageName,
  formatVersion,
  kindLabel,
} from "@/lib/litespm/format";
import type { PackageDetailResponse, PackageDetailData } from "@/lib/litespm/types";
import { CopyButton } from "../code-block";
import { InstallBar } from "../install-bar";
import { PACKAGE_DETAIL_PREFETCH_CACHE } from "../package-card";
import { AvailabilityBadge, FactRow, KindBadge } from "../primitives";
import { CheckItWorks, InstallSection } from "./package-install";
import {
  SourceDocSection,
  relativeTime,
  useSourceDocs,
  type SourceDocsState,
} from "./package-source-docs";

export function PackageView({ linkKey, initial }: { linkKey: string; initial?: PackageDetailData }) {
  const navigate = useApp((s) => s.navigate);
  const [data, setData] = React.useState<PackageDetailData | null>(initial ?? null);
  const [state, setState] = React.useState<"loading" | "found" | "missing" | "error">(initial ? "found" : "loading");
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    const onFound = (detail: PackageDetailData) => {
      document.title = `${displayPackageName(detail.name)} — LiteSPM`;
      recordView({ linkKey: detail.linkKey, name: detail.name, kind: detail.kind });
      fetch("/api/litespm/view", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ linkKey: detail.linkKey, kind: detail.kind, name: detail.name }),
      }).catch(() => {});
    };
    // The server already rendered this row: record the view, skip the fetch.
    if (initial) {
      setData(initial);
      setState("found");
      onFound(initial);
      return;
    }
    // Check prefetched cache on hover: render instantly in 0ms!
    const prefetched = PACKAGE_DETAIL_PREFETCH_CACHE.get(linkKey) as PackageDetailResponse | undefined;
    if (prefetched?.found && prefetched.detail) {
      setData(prefetched.detail);
      setState("found");
      onFound(prefetched.detail);
      return;
    }
    setState("loading");
    fetch(`/api/litespm/package/${encodeURIComponent(linkKey)}`)
      .then((r) => {
        if (r.status === 404) return null;
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((response: PackageDetailResponse | null) => {
        if (cancelled) return;
        if (response?.found && response.detail) {
          setData(response.detail);
          setState("found");
          onFound(response.detail);
        } else {
          setState("missing");
        }
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
  }, [linkKey, initial, attempt]);

  if (state === "loading") {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
        <div className="h-8 w-40 animate-pulse rounded bg-muted/40" />
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-muted/30" />
        <div className="mt-4 h-64 animate-pulse rounded-2xl bg-muted/20" />
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-24 text-center sm:px-6" role="alert">
        <PackageIcon className="mx-auto h-10 w-10 text-muted-foreground/40" />
        <h1 className="mt-4 text-[22px] font-semibold">Could not load package details</h1>
        <p className="mt-2 text-[13.5px] text-muted-foreground">
          The catalog request for “{linkKey}” failed temporarily.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button className="rounded-xl" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
          <Button variant="outline" className="rounded-xl" onClick={() => navigate(exploreHash({}))}>
            <ArrowLeft className="h-4 w-4" /> Back to the marketplace
          </Button>
        </div>
      </div>
    );
  }

  if (state === "missing" || !data) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-24 text-center sm:px-6">
        <PackageIcon className="mx-auto h-10 w-10 text-muted-foreground/40" />
        <h1 className="mt-4 text-[22px] font-semibold">Package not found</h1>
        <p className="mt-2 text-[13.5px] text-muted-foreground">
          No catalog listing resolves to “{linkKey}”. It may have been renamed
          or removed in a newer release.
        </p>
        <Button className="mt-6 rounded-xl" onClick={() => navigate(exploreHash({}))}>
          <ArrowLeft className="h-4 w-4" /> Back to the marketplace
        </Button>
      </div>
    );
  }

  return <PackageDetailBody key={data.linkKey} data={data} />;
}

function PackageDetailBody({ data }: { data: PackageDetailData }) {
  const navigate = useApp((s) => s.navigate);
  const compareKeys = useApp((s) => s.compareKeys);
  const toggleCompare = useApp((s) => s.toggleCompare);
  const selectedAgent = useApp((s) => s.selectedAgent);
  const setSelectedAgent = useApp((s) => s.setSelectedAgent);
  const { isWatched, toggle } = useWatchlist();

  const defaultHost = selectedAgent && data.installTargets.some((t) => t.id === selectedAgent)
    ? selectedAgent
    : data.installTargets.some((t) => t.id === "claude-code")
    ? "claude-code"
    : (data.installTargets[0]?.id ?? selectedAgent ?? "claude-code");
  const [host, setHost] = React.useState<string>(defaultHost);
  // null follows the CLI tab's target agent; a pick in the Manual tab overrides it.
  const [selectedHostId, setSelectedHostId] = React.useState<string | null>(null);
  const sourceDocs = useSourceDocs(data.linkKey);
  const [showAllHosts, setShowAllHosts] = React.useState(false);
  React.useEffect(() => setHost(defaultHost), [defaultHost]);

  const watched = isWatched(data.linkKey);
  const inCompare = compareKeys.includes(data.linkKey);

  const incompatibleAgent = Boolean(
    selectedAgent && data.installable && !data.installTargets.some((t) => t.id === selectedAgent),
  );
  const installCommand = data.installable && !incompatibleAgent
    ? `litespm install ${shellArg(data.id)}${host ? ` --agent ${shellArg(host)}` : ""}`
    : null;

  const cursorInstallUri = React.useMemo(() => {
    if (!data.installable || data.kind !== "mcp") return null;
    if (data.url) {
      return `cursor://anysphere.cursor-mcp/install?name=${encodeURIComponent(data.slug)}&url=${encodeURIComponent(data.url)}`;
    }
    // Only a publisher-declared launch line is offered. The old fallback
    // invented `npx -y <slug>` for rows that never published a command.
    if (!data.command) return null;
    const args = data.args ?? [];
    return `cursor://anysphere.cursor-mcp/install?name=${encodeURIComponent(data.slug)}&command=${encodeURIComponent(data.command)}&args=${encodeURIComponent(JSON.stringify(args))}`;
  }, [data]);

  // No litespm:// protocol handler is registered in the CLI yet;
  // keep null so users don't hit an OS "no app found" dialog.
  const litespmInstallUri: string | null = null;

  const targetKindLabel =
    data.kind === "skill" ? "skill targets" : "agent hosts";

  const versionDisplay = data.version ? formatVersion(data.version) : null;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-2">
        <ol className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground">
          <li>
            <button
              type="button"
              onClick={() => navigate(exploreHash({}))}
              className="inline-flex items-center gap-1 transition-colors hover:text-brand"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Marketplace</span>
            </button>
          </li>
          <li aria-hidden="true" className="text-border">/</li>
          <li>
            <button
              type="button"
              onClick={() => navigate(exploreHash({ kind: data.kind }))}
              className="transition-colors hover:text-brand"
            >
              {kindLabel(data.kind)}
            </button>
          </li>
          <li aria-hidden="true" className="text-border">/</li>
          <li aria-current="page" className="max-w-[240px] truncate font-semibold text-foreground sm:max-w-[360px]">
            {displayPackageName(data.name)}
          </li>
        </ol>
      </nav>

      {/* Header */}
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={data.kind} />
            <AvailabilityBadge
              installable={data.installable}
              label={data.availability.label}
              title={data.availability.plain}
            />
            {data.kind === "skill" && data.installTargets.length > 0 && (
              <span className="inline-flex max-w-full flex-wrap items-center gap-1" title="Agent targets LiteSPM can write a skill folder into">
                {["claude-code", "codex", "cursor"].filter((id) => data.installTargets.some((x) => x.id === id)).map((id) => (
                  <span key={id} className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground">
                    {id === "claude-code" ? "Claude Code" : id === "codex" ? "Codex" : "Cursor"}
                  </span>
                ))}
                {data.installTargets.length > 3 && (
                  <span className="rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 font-mono text-[10.5px] uppercase tracking-wide text-muted-foreground">
                    +{Math.max(0, data.installTargets.length - 3)} more
                  </span>
                )}
              </span>
            )}

            {versionDisplay && (
              <span
                className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/30 px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
                title="Package release version / revision"
              >
                <GitCommit className="h-3 w-3 text-muted-foreground/60" />
                {versionDisplay}
              </span>
            )}

            {data.pluginSpec && (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                  data.pluginSpec.pinningStatus === "version"
                    ? "border-brand/40 bg-brand-soft text-brand"
                    : data.pluginSpec.pinningStatus === "commit"
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
                    : "border-border/80 bg-muted/50 text-muted-foreground"
                }`}
              >
                <Lock className="h-3 w-3" />
                {data.pluginSpec.pinningBadge}
              </span>
            )}
          </div>

          <h1 className="mt-2.5 text-[clamp(1.6rem,3.4vw,2.3rem)] font-semibold leading-tight tracking-[-0.03em]">
            {displayPackageName(data.name)}
          </h1>


          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              {data.publisher.verified && <ShieldCheck className="h-3.5 w-3.5 text-brand" />}
              {data.publisher.url ? (
                <a
                  href={data.publisher.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-foreground/90 hover:text-brand"
                >
                  {data.publisher.name}
                </a>
              ) : (
                <span className="font-medium text-foreground/90">{data.publisher.name}</span>
              )}
            </span>
            {data.repoUrl && (
              <span className="inline-flex items-center gap-1 text-muted-foreground/70">
                ·
                <a
                  href={data.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[12px] font-mono text-muted-foreground hover:text-brand"
                >
                  <Github className="h-3 w-3" />
                  <span>
                    {data.repoUrl
                      .replace(/^https:\/\/(www\.)?github\.com\//, "")
                      .replace(/^https:\/\/(www\.)?gitlab\.com\//, "gitlab/")
                      .replace(/\.git$/, "")}
                  </span>
                  <ExternalLink className="h-2.5 w-2.5 opacity-60" />
                </a>
              </span>
            )}
            {data.distributor && (
              <span className="text-muted-foreground/60">
                · distributed by {data.distributor.name}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data.repoUrl ? (
            <a
              href={data.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand/40 bg-brand-soft px-3 text-[12.5px] font-semibold text-brand transition-colors hover:bg-brand/20"
              title={`View repository on GitHub: ${data.repoUrl}`}
            >
              <Github className="h-4 w-4" />
              <span>GitHub</span>
              <ExternalLink className="h-3 w-3 opacity-70" />
            </a>
          ) : data.url && /^https?:\/\//i.test(data.url) ? (
            <a
              href={data.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 text-[12.5px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand"
              title={`Official endpoint / site: ${data.url}`}
            >
              <Globe className="h-4 w-4 text-brand" />
              <span>Official Site</span>
              <ExternalLink className="h-3 w-3 opacity-70" />
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => toggleCompare(data.linkKey)}
            aria-pressed={inCompare}
            className={cnButton(inCompare)}
            title={inCompare ? "Remove from compare" : "Add to compare"}
          >
            <GitCompareArrows className="h-4 w-4" />
            <span className="hidden sm:inline">{inCompare ? "Comparing" : "Compare"}</span>
          </button>
          <button
            type="button"
            onClick={() => toggle({ linkKey: data.linkKey, name: data.name, kind: data.kind })}
            aria-pressed={watched}
            className={cnButton(watched)}
            title={watched ? "Remove from watchlist" : "Save to watchlist"}
          >
            {watched ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
            <span className="hidden sm:inline">{watched ? "Watching" : "Watch"}</span>
          </button>
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border/80 bg-card px-3 text-[12.5px] font-medium text-foreground/90 transition-colors hover:border-brand/50 hover:text-brand"
                title="Claim or verify this listing on LiteSPM"
              >
                <ShieldCheck className="h-4 w-4 text-brand" />
                <span className="hidden sm:inline">Claim Listing</span>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-84 p-4 text-[12px]" align="end">
              <div className="flex items-center gap-2 border-b border-border/60 pb-2.5">
                <ShieldCheck className="h-4 w-4 text-brand" />
                <span className="font-semibold text-foreground">Maintainer Verification</span>
              </div>
              <p className="mt-2.5 leading-relaxed text-muted-foreground">
                Are you the author or maintainer of <strong className="text-foreground">{data.name}</strong>?
              </p>
              <div className="mt-3 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 p-2.5 font-mono text-[11px]">
                <p className="text-[10.5px] font-sans font-medium text-muted-foreground">Add official LiteSPM badge to README:</p>
                <div className="flex items-center justify-between gap-1 overflow-hidden">
                  <code className="truncate text-foreground/90 font-mono text-[10px]">
                    {`[![LiteSPM](https://img.shields.io/badge/install-litespm-10b981?logo=terminal)](${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/package/${encodeURIComponent(data.linkKey)})`}
                  </code>
                  <CopyButton
                    value={`[![LiteSPM](https://img.shields.io/badge/install-litespm-10b981?logo=terminal)](${process.env.NEXT_PUBLIC_SITE_ORIGIN || "https://litespm-web.sarveshbh-2022.workers.dev"}/package/${encodeURIComponent(data.linkKey)})`}
                    label="Copy"
                  />
                </div>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-muted-foreground">Need verified status?</span>
                <Button size="sm" variant="outline" className="h-7 text-[11.5px]" onClick={() => navigate("/publish")}>
                  Submit Updates →
                </Button>
              </div>
            </PopoverContent>
          </Popover>
          <CopyButton
            value={`${typeof window !== "undefined" ? window.location.origin : ""}/package/${encodeURIComponent(data.linkKey)}`}
            label="Link"
          />
        </div>
      </div>

      <PackageSummary key={data.linkKey} text={data.summary} />

      {/* Also available as — the same tool under other kinds or publishers */}
      {data.alsoAvailable.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            <Layers className="h-3.5 w-3.5 text-brand" /> Also available as
          </span>
          {data.alsoAvailable.map((twin) => (
            <button
              key={twin.linkKey}
              type="button"
              onClick={() => navigate(`#/package/${encodeURIComponent(twin.linkKey)}`)}
              title={`${twin.publisher}${twin.installable ? " — installable" : " — discovery only"}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-brand/40 hover:text-brand"
            >
              <KindBadge kind={twin.kind} />
              <span className="max-w-[180px] truncate">{twin.publisher}</span>
            </button>
          ))}
        </div>
      )}

      <div className="mt-7 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-6">
      <InstallSection
        data={data}
        host={host}
        setHost={setHost}
        selectedAgent={selectedAgent}
        onSwitchAgent={(id) => {
          setSelectedAgent(id);
          setHost(id);
        }}
        installCommand={installCommand}
        cursorInstallUri={cursorInstallUri}
        litespmInstallUri={litespmInstallUri}
        skillMdUrl={data.kind === "skill" && sourceDocs.status === "done" && sourceDocs.data?.kind === "skill-md" ? sourceDocs.data.rawUrl : undefined}
        targetKindLabel={targetKindLabel}
        selectedHostId={selectedHostId}
        setSelectedHostId={setSelectedHostId}
      />

      <SourceDocSection
        state={sourceDocs}
        kind={data.kind}
        fallbackSourceUrl={data.skillSource ?? data.repoUrl ?? null}
      />

      {/* Plain-language capability bullets when declared tools exist */}
      {data.kind === "mcp" && data.tools.length > 0 && (
        <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="cando-title">
          <h2 id="cando-title" className="text-[15px] font-semibold">What you can do with it</h2>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {data.tools.slice(0, 8).map((tool) => (
              <li key={tool.name} className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2">
                <code className="font-mono text-[11.5px] font-semibold text-brand">{tool.name}</code>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                  {(tool.description || "No description published.").split(/(?<=[.!?])\s/)[0]}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Technical details & verification tucked in a clean collapsible drawer */}
      <details className="group rounded-2xl border border-border/70 bg-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-[14px] font-semibold text-foreground hover:text-brand [&::-webkit-details-marker]:hidden">
          <span>Technical details &amp; setup verification</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-6 border-t border-border/60 p-5">
      {!incompatibleAgent && <CheckItWorks data={data} host={host} />}

      {/* =========================================================================
          TYPE-SPECIFIC SECTION 1: MCP SERVER EXPERIENCE
          ========================================================================= */}
      {data.kind === "mcp" && data.mcpSpec && (
        <div className="space-y-6">
          {/* Permissions & Scopes Card */}
          <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="perms-title">
            <div className="flex items-center justify-between">
              <h2 id="perms-title" className="flex items-center gap-2 text-[15px] font-semibold">
                <Shield className="h-4 w-4 text-brand" /> Permissions & Access Scopes
              </h2>
              <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] font-medium text-brand">
                {data.mcpSpec.authType}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {data.mcpSpec.authDescription}
            </p>

            {data.mcpSpec.hasDeclaredTools ? (
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {/* Read Operations */}
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-3.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-emerald-600 dark:text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" />
                    Read Operations ({data.mcpSpec.permissions.read.length})
                  </div>
                  <ul className="mt-2 space-y-1 text-[11.5px] text-muted-foreground">
                    {data.mcpSpec.permissions.read.slice(0, 4).map((p) => (
                      <li key={p.name} className="truncate font-mono">
                        • {p.name}
                      </li>
                    ))}
                    {data.mcpSpec.permissions.read.length === 0 && (
                      <li className="italic text-muted-foreground/85">No read tools declared</li>
                    )}
                  </ul>
                </div>

                {/* Write Operations */}
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-3.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-amber-600 dark:text-amber-400">
                    <span className="h-2 w-2 rounded-full bg-amber-500" />
                    Write Operations ({data.mcpSpec.permissions.write.length})
                  </div>
                  <ul className="mt-2 space-y-1 text-[11.5px] text-muted-foreground">
                    {data.mcpSpec.permissions.write.slice(0, 4).map((p) => (
                      <li key={p.name} className="truncate font-mono">
                        • {p.name}
                      </li>
                    ))}
                    {data.mcpSpec.permissions.write.length === 0 && (
                      <li className="italic text-muted-foreground/85">No state-modifying operations</li>
                    )}
                  </ul>
                </div>

                {/* Destructive Operations */}
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.04] p-3.5">
                  <div className="flex items-center gap-1.5 text-[12px] font-semibold text-rose-600 dark:text-rose-400">
                    <span className="h-2 w-2 rounded-full bg-rose-500" />
                    Destructive Operations ({data.mcpSpec.permissions.destructive.length})
                  </div>
                  <ul className="mt-2 space-y-1 text-[11.5px] text-muted-foreground">
                    {data.mcpSpec.permissions.destructive.slice(0, 4).map((p) => (
                      <li key={p.name} className="truncate font-mono">
                        • {p.name}
                      </li>
                    ))}
                    {data.mcpSpec.permissions.destructive.length === 0 && (
                      <li className="italic text-muted-foreground/85">Zero destructive actions</li>
                    )}
                  </ul>
                </div>
              </div>
            ) : (
              <div className="mt-3 text-[12px] leading-relaxed text-muted-foreground">
                <p>
                  This server lists its tools when your AI app connects, so your app will show each tool and ask for approval before running it.
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className="rounded bg-muted/80 px-2 py-0.5 font-mono text-[11px] text-foreground/80">
                    Transport: {data.transport || (data.command ? "stdio" : "unknown")}
                  </span>
                  {data.url && (
                    <span className="max-w-full truncate rounded bg-muted/80 px-2 py-0.5 font-mono text-[11px] text-foreground/80">
                      Endpoint: {data.url}
                    </span>
                  )}
                </div>
              </div>
            )}          </section>

          {/* Connection & Required Env Vars */}
          {data.mcpSpec.envVars.length > 0 && (
            <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="env-title">
              <h2 id="env-title" className="flex items-center gap-2 text-[15px] font-semibold">
                <Key className="h-4 w-4 text-brand" /> Environment Variables & Secrets
              </h2>
              <p className="mt-1 text-[12.5px] text-muted-foreground">
                Set these environment variables before launching your agent host to authenticate this server.
              </p>
              <div className="mt-3 space-y-2">
                {data.mcpSpec.envVars.map((env) => (
                  <div
                    key={env.name}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-muted/20 p-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-[12.5px] font-semibold text-brand">{env.name}</code>
                        {env.required ? (
                          <span className="rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-500">
                            Required
                          </span>
                        ) : (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            Optional
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted-foreground">{env.description}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="max-w-[280px] truncate rounded bg-muted/50 px-2 py-1 font-mono text-[11px] text-muted-foreground">
                        {env.example}
                      </code>
                      <CopyButton value={env.example} label="Copy export" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}



          {/* Functions & Tools Catalog: only when the catalog declares tools */}
          {data.mcpSpec.hasDeclaredTools && data.mcpSpec.functions.length > 0 && (
          <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="tools-title">
            <h2 id="tools-title" className="flex items-center gap-2 text-[15px] font-semibold">
              <Code2 className="h-4 w-4 text-brand" /> Tools & Capabilities ({data.mcpSpec.functions.length})
            </h2>
            <>                <p className="mt-1 text-[12.5px] text-muted-foreground">
                  Declared inventory of MCP tools exposed to your agent:
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {data.mcpSpec.functions.map((fn) => (
                    <div
                      key={fn.name}
                      className="rounded-xl border border-border/60 bg-muted/20 p-3.5 transition-colors hover:border-brand/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[12.5px] font-semibold text-foreground">
                          {fn.name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            fn.category === "read"
                              ? "bg-emerald-500/10 text-emerald-500"
                              : fn.category === "write"
                              ? "bg-amber-500/10 text-amber-500"
                              : "bg-rose-500/10 text-rose-500"
                          }`}
                        >
                          {fn.category}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
                        {fn.description}
                      </p>
                      {fn.parameterDetails && fn.parameterDetails.length > 0 ? (
                        <details className="group/params mt-2.5 border-t border-border/40 pt-2">
                          <summary className="flex cursor-pointer items-center justify-between font-mono text-[10.5px] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                            <span>Parameters ({fn.parameterDetails.length})</span>
                            <span className="text-brand group-open/params:hidden">+ expand</span>
                            <span className="hidden text-brand group-open/params:inline">− collapse</span>
                          </summary>
                          <div className="mt-2 divide-y divide-border/40 rounded-lg border border-border/50 bg-background/70">
                            {fn.parameterDetails.map((p) => (
                              <div key={p.name} className="flex flex-col gap-0.5 px-2.5 py-1.5 text-[11px]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-foreground">{p.name}</span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
                                      {p.type}
                                    </span>
                                    <span
                                      className={`rounded px-1.5 py-0.5 text-[9.5px] font-semibold ${
                                        p.required
                                          ? "bg-brand-soft text-brand"
                                          : "bg-muted/60 text-muted-foreground"
                                      }`}
                                    >
                                      {p.required ? "Required" : "Optional"}
                                    </span>
                                  </div>
                                </div>
                                {p.description && (
                                  <p className="text-[11px] leading-snug text-muted-foreground">{p.description}</p>
                                )}
                              </div>
                            ))}
                          </div>
                        </details>
                      ) : fn.parameters && fn.parameters.length > 0 ? (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-border/40 pt-2">
                          <span className="font-mono text-[10px] text-muted-foreground/70">params:</span>
                          {fn.parameters.map((p) => (
                            <span
                              key={p}
                              className="rounded border border-border/60 bg-background/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                            >
                              {p}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
          </section>
          )}
        </div>
      )}

      {/* =========================================================================
          TYPE-SPECIFIC SECTION 2: SKILL EXPERIENCE
          ========================================================================= */}
      {data.kind === "skill" && data.skillSpec && (
        <div className="space-y-6">
          {/* Catalog-declared skill rules. Tabs with nothing to show are not rendered. */}
          {(() => {
            const spec = data.skillSpec!;
            const tabs: Array<{ id: string; label: string }> = [];
            if (spec.triggerRules.length > 0) tabs.push({ id: "triggers", label: "Trigger Rules" });
            if (spec.skipRules.length > 0) tabs.push({ id: "skips", label: "Skip Rules" });
            if (spec.instructions.trim()) tabs.push({ id: "instructions", label: "Instructions" });
            if (spec.fileTree.length > 0) tabs.push({ id: "files", label: "File Structure" });
            if (tabs.length === 0) return null;
            return (
              <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="skill-title">
                <div className="flex items-center justify-between gap-3">
                  <h2 id="skill-title" className="flex items-center gap-2 text-[15px] font-semibold">
                    <FileCode className="h-4 w-4 text-brand" /> Skill rules
                  </h2>
                </div>
                <Tabs defaultValue={tabs[0].id} className="mt-3">
                  <TabsList className="h-auto w-full flex-wrap justify-start bg-muted/40 p-1">
                    {tabs.map((t) => (
                      <TabsTrigger key={t.id} value={t.id} className="flex-none px-3 text-[12px]">
                        {t.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>

                  {spec.triggerRules.length > 0 && (
                    <TabsContent value="triggers" className="mt-2">
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.04] p-4">
                        <p className="flex items-center gap-2 text-[13px] font-semibold text-emerald-600 dark:text-emerald-400">
                          <Zap className="h-4 w-4" /> Activation conditions (when to read this skill)
                        </p>
                        <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-foreground/90">
                          {spec.triggerRules.map((rule, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" />
                              <span>{rule}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </TabsContent>
                  )}

                  {spec.skipRules.length > 0 && (
                    <TabsContent value="skips" className="mt-2">
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.04] p-4">
                        <p className="flex items-center gap-2 text-[13px] font-semibold text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="h-4 w-4" /> Skip rules (when the agent should avoid triggering)
                        </p>
                        <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-foreground/90">
                          {spec.skipRules.map((rule, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                              <span>{rule}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </TabsContent>
                  )}

                  {spec.instructions.trim() && (
                    <TabsContent value="instructions" className="mt-2">
                      <div className="relative rounded-xl border border-border/70 bg-muted/30 p-4 font-mono text-[12px] leading-relaxed text-foreground/90">
                        <div className="absolute right-3 top-3">
                          <CopyButton value={spec.instructions} label="Copy prompt" />
                        </div>
                        <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap pr-16">{spec.instructions}</pre>
                      </div>
                    </TabsContent>
                  )}

                  {spec.fileTree.length > 0 && (
                    <TabsContent value="files" className="mt-2">
                      <div className="space-y-2 rounded-xl border border-border/70 bg-muted/20 p-4">
                        {spec.fileTree.map((item) => (
                          <div
                            key={item.path}
                            className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-card px-3 py-2 text-[12px]"
                          >
                            <span className="font-mono font-medium text-brand">{item.path}</span>
                            <span className="text-muted-foreground">{item.description}</span>
                          </div>
                        ))}
                      </div>
                    </TabsContent>
                  )}
                </Tabs>
              </section>
            );
          })()}

        </div>
      )}

      {/* =========================================================================
          TYPE-SPECIFIC SECTION 3: PLUGIN EXPERIENCE
          ========================================================================= */}
      {data.kind === "plugin" && data.pluginSpec && (
        <div className="space-y-6">
          {/* Manifest Breakdown */}
          <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="plugman-title">
            <div className="flex items-center justify-between">
              <h2 id="plugman-title" className="flex items-center gap-2 text-[15px] font-semibold">
                <Layers className="h-4 w-4 text-brand" /> Plugin Source &amp; Components
              </h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  data.pluginSpec.pinningStatus !== "unpinned"
                    ? "bg-brand-soft text-brand"
                    : "bg-amber-500/10 text-amber-500"
                }`}
              >
                {data.pluginSpec.pinningBadge}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-muted-foreground">
              {data.pluginSpec.pinningExplanation}
            </p>

            <div className="mt-4 space-y-3">
              {/* Bundled Skills */}
              {data.pluginSpec.manifest.skills.length > 0 && (
                <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    Bundled Skills ({data.pluginSpec.manifest.skills.length})
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {data.pluginSpec.manifest.skills.map((s) => (
                      <div key={s.name} className="flex items-center justify-between text-[12.5px]">
                        <span className="font-medium text-foreground">{s.name}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{s.path}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Bundled MCP Servers */}
              {data.pluginSpec.manifest.mcpServers.length > 0 && (
                <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    Bundled MCP Servers ({data.pluginSpec.manifest.mcpServers.length})
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {data.pluginSpec.manifest.mcpServers.map((s) => (
                      <div key={s.name} className="flex items-center justify-between text-[12.5px]">
                        <span className="font-mono text-brand">{s.name}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{s.transport}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Host-specific extras */}
              {data.pluginSpec.manifest.hostExtras.length > 0 && (
                <div className="rounded-xl border border-border/60 bg-muted/20 p-3.5">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                    Host-Specific Extras (Commands & Hooks)
                  </p>
                  <p className="mt-1 text-[11.5px] text-muted-foreground">
                    These components run only on natively compatible hosts. LiteSPM isolates portable
                    skills and MCP servers so other hosts can still run the portable parts:
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {data.pluginSpec.manifest.hostExtras.map((e) => (
                      <div key={e.name} className="flex items-center justify-between text-[12px]">
                        <span className="font-mono text-foreground">{e.name}</span>
                        <span className="text-muted-foreground/80">{e.description}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}


            </div>
          </section>
        </div>
      )}

      {/* Try prompts & related */}
      <div className="min-w-0 space-y-6">
          {/* Try prompts */}
          {data.prompts.length > 0 && (
            <section aria-labelledby="try-title">
              <h2 id="try-title" className="text-[15px] font-semibold">
                Try it once installed
              </h2>
              <div className="mt-3 space-y-3">
                {data.prompts.map((prompt) => (
                  <div
                    key={prompt.id}
                    className="rounded-xl border border-border/70 bg-card p-4 transition-colors hover:border-brand/40"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-[13px] font-semibold">
                          <Play className="h-3.5 w-3.5 text-brand" /> {prompt.label}
                        </p>
                        <p className="mt-1.5 rounded-lg bg-muted/40 px-3 py-2 font-mono text-[12px] leading-relaxed">
                          {prompt.prompt}
                        </p>
                        <p className="mt-1.5 text-[11px] text-muted-foreground/80">{prompt.basis}</p>
                      </div>
                      <CopyButton value={prompt.prompt} label="Copy" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
        </div>
      </details>

      {/* Related (deduplicated by display name) */}
      {(() => {
        const selfKey = displayPackageName(data.name).toLowerCase().replace(/\b(mcp\s+server|mcp|server|skill|plugin)\b/g, "").trim();
        const seenRel = new Set<string>([selfKey]);
        const uniqueRelated = data.related.filter((rel) => {
          const key = displayPackageName(rel.name).toLowerCase().replace(/\b(mcp\s+server|mcp|server|skill|plugin)\b/g, "").trim();
          if (!key || seenRel.has(key)) return false;
          seenRel.add(key);
          return true;
        });
        if (uniqueRelated.length === 0) return null;
        return (
          <section aria-labelledby="related-title">
            <h2 id="related-title" className="text-[15px] font-semibold">
              Related tools
            </h2>
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-2">
              {uniqueRelated.slice(0, 4).map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => navigate(`#/package/${encodeURIComponent(rel.linkKey)}`)}
                  className="group min-w-0 rounded-xl border border-border/70 bg-card p-3.5 text-left transition-colors hover:border-brand/40"
                >
                  <div className="flex items-center gap-2">
                    <KindBadge kind={rel.kind} />
                    <span className="truncate text-[13px] font-semibold">{displayPackageName(rel.name)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-muted-foreground">
                    {rel.summary}
                  </p>
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      </div>

        {/* Sidebar */}
        <aside className="min-w-0 space-y-5">
          {/* Safe & reversible install — installable packages only */}
          {data.availability.installable && (
            <section className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-5 shadow-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-brand" />
                <h3 className="text-[13.5px] font-semibold text-foreground">Safe &amp; reversible</h3>
              </div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                LiteSPM saves a backup before changing your settings. Run <code className="font-mono text-foreground">litespm undo</code> anytime to revert cleanly.
              </p>
              <button
                type="button"
                onClick={() => navigate("#/docs/security")}
                className="mt-2.5 text-[12px] font-medium text-brand hover:underline"
              >
                How safety &amp; backups work →
              </button>
            </section>
          )}

          <QuickStats data={data} versionDisplay={versionDisplay} sourceDocs={sourceDocs} />

          {/* Compatible Hosts */}
          {data.installTargets.length > 0 && (
          <section className="rounded-2xl border border-border/70 bg-card p-5">
            <h2 className="flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              <Cable className="h-3.5 w-3.5" /> Works with
            </h2>
            <p className="mt-2 text-[12px] text-muted-foreground">
              Compatible with these AI coding apps:
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {(showAllHosts ? data.installTargets : data.installTargets.slice(0, 12)).map((target) => (
                <span
                  key={target.id}
                  className="rounded-md border border-border/60 bg-muted/30 px-2 py-0.5 text-[11px] text-muted-foreground"
                >
                  {target.name}
                </span>
              ))}
              {data.installTargets.length > 12 && (
                <button
                  type="button"
                  aria-expanded={showAllHosts}
                  onClick={() => setShowAllHosts((v) => !v)}
                  className="rounded-md border border-brand/30 bg-brand-soft px-2 py-0.5 text-[11px] font-medium text-brand hover:bg-brand/20"
                >
                  {showAllHosts ? "Show fewer" : `+${data.installTargets.length - 12} more`}
                </button>
              )}
            </div>
          </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function cnButton(active: boolean): string {
  return `inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-medium transition-colors ${
    active
      ? "border-brand/50 bg-brand-soft text-brand"
      : "border-border/70 bg-background text-muted-foreground hover:border-brand/40 hover:text-foreground"
  }`;
}

/**
 * A listing's summary, led by its first sentence. Skill descriptions are
 * written for a model to match against ("TRIGGER — … SKIP only when …"), so
 * a long one is cut at the first sentence or trigger marker and the rest sits
 * behind "Show full description" instead of filling the page.
 */
function PackageSummary({ text }: { text: string | null | undefined }) {
  const [open, setOpen] = React.useState(false);
  const full = (text ?? "").trim();
  if (!full) {
    return (
      <p className="mt-5 max-w-[76ch] text-[14.5px] leading-relaxed text-muted-foreground">
        The publisher did not publish a summary for this listing.
      </p>
    );
  }
  const marker = full.search(/\b(TRIGGER|SKIP|Use (this|when)|MUST)\b/);
  const sentence = full.search(/[.!?](\s|$)/);
  let cut = -1;
  if (marker > 40) cut = marker;
  if (sentence > 40 && (cut === -1 || sentence + 1 < cut)) cut = sentence + 1;
  const lead = cut > 0 && full.length > 260 ? full.slice(0, cut).trim().replace(/[\s—–-]+$/, "") : full;
  const truncated = lead.length < full.length;
  return (
    <div className="mt-5 max-w-[76ch] text-[14.5px] leading-relaxed text-muted-foreground">
      <p>{open || !truncated ? full : lead}</p>
      {truncated && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mt-1.5 text-[12.5px] font-medium text-brand hover:underline"
        >
          {open ? "Show less" : "Show full description"}
        </button>
      )}
    </div>
  );
}

/** Right-rail facts: live repository stats when the server has them, plus catalog facts. Unknowns are hidden. */
function QuickStats({
  data,
  versionDisplay,
  sourceDocs,
}: {
  data: PackageDetailData;
  versionDisplay: string | null;
  sourceDocs: SourceDocsState;
}) {
  const live = sourceDocs.status === "done" ? sourceDocs.data : null;
  const repo = live?.repo;
  const nf = new Intl.NumberFormat("en-US");
  const updatedIso = live?.lastCommitAt ?? repo?.pushedAt ?? null;
  const stars = repo?.stars ?? data.stars;

  return (
    <section className="rounded-2xl border border-border/70 bg-card p-5" aria-labelledby="stats-title">
      <h2 id="stats-title" className="text-[13px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        Details
      </h2>
      <dl className="mt-2">
        {stars != null && (
          <FactRow label="GitHub stars">
            <span>{nf.format(stars)}</span>
          </FactRow>
        )}
        {repo?.forks != null && <FactRow label="Forks">{nf.format(repo.forks)}</FactRow>}
        {repo?.license && <FactRow label="License">{repo.license}</FactRow>}
        {repo?.language && <FactRow label="Language">{repo.language}</FactRow>}
        {updatedIso && relativeTime(updatedIso) && (
          <FactRow label="Updated">
            <time dateTime={updatedIso} title={new Date(updatedIso).toUTCString()}>
              {relativeTime(updatedIso)}
            </time>
          </FactRow>
        )}
        <FactRow label="Type">{kindLabel(data.kind)}</FactRow>
        {data.category && <FactRow label="Category">{data.category}</FactRow>}
        {versionDisplay && <FactRow label="Version">{versionDisplay}</FactRow>}
        {data.url && /^https?:\/\//i.test(data.url) && (
          <FactRow label="Endpoint">
            <a
              href={data.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex max-w-[180px] items-center gap-1 truncate font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
            >
              <span className="truncate">{data.url.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
            </a>
          </FactRow>
        )}
      </dl>
      {live?.sourceUrl && (
        <a
          href={live.sourceUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:underline"
        >
          <Github className="h-3.5 w-3.5" /> View on GitHub <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </section>
  );
}