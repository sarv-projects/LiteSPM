"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { ArrowRight, CheckCircle2, GitCompareArrows, Loader2, Search, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useApp, exploreHash } from "@/lib/litespm/router";
import { displayPackageName } from "@/lib/litespm/format";
import type { CatalogListResponse, CompareColumn } from "@/lib/litespm/types";
import { InstallBar } from "../install-bar";
import { AvailabilityBadge, KindBadge } from "../primitives";
import { RankBadge } from "../rank-badge";

const SEARCHABLE_COUNT = 6;

export function CompareView({ keys }: { keys: string[] }) {
  const navigate = useApp((s) => s.navigate);
  const compareKeys = useApp((s) => s.compareKeys);
  const clearCompare = useApp((s) => s.clearCompare);
  const toggleCompare = useApp((s) => s.toggleCompare);
  const [diffOnly, setDiffOnly] = React.useState(false);
  const [columns, setColumns] = React.useState<CompareColumn[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState(false);
  const [reloadKey, setReloadKey] = React.useState(0);
  const [suggestions, setSuggestions] = React.useState<CatalogListResponse | null>(null);
  const [search, setSearch] = React.useState("");
  const [searching, setSearching] = React.useState(false);

  const activeKeys = keys.length > 0 ? keys : compareKeys;

  React.useEffect(() => {
    if (activeKeys.length === 0) {
      setColumns([]);
      setError(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    fetch(`/api/litespm/compare?keys=${activeKeys.map(encodeURIComponent).join(",")}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: { columns?: CompareColumn[] }) => {
        if (!cancelled) setColumns(data.columns ?? []);
      })
      .catch(() => {
        if (!cancelled) {
          setColumns([]);
          setError(true);
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [activeKeys.join(","), reloadKey]);

  React.useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setSuggestions(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      fetch(`/api/litespm/list?q=${encodeURIComponent(q)}&pageSize=${SEARCHABLE_COUNT}&sort=relevance&facets=0`)
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data: CatalogListResponse) => {
          if (!cancelled) setSuggestions(data);
        })
        .catch(() => {
          if (!cancelled) setSuggestions(null);
        })
        .finally(() => !cancelled && setSearching(false));
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search]);

  const addColumn = (linkKey: string) => {
    const next = Array.from(new Set([...activeKeys, linkKey])).slice(0, 4);
    setSearch("");
    setSuggestions(null);
    navigate(`#/compare?keys=${next.map(encodeURIComponent).join(",")}`);
  };

  const removeColumn = (linkKey: string) => {
    if (compareKeys.includes(linkKey)) {
      toggleCompare(linkKey);
    }
    const next = activeKeys.filter((k) => k !== linkKey);
    navigate(next.length === 0 ? "#/compare" : `#/compare?keys=${next.map(encodeURIComponent).join(",")}`);
  };

  const handleClear = () => {
    clearCompare();
    navigate("#/compare");
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand">
            Compare
          </p>
          <h1 className="mt-1 text-[26px] font-semibold tracking-tight sm:text-[30px]">
            Packages, side by side
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {activeKeys.length} of 4 slots used. Add packages from any card&apos;s compare icon,
            or search below.
          </p>
        </div>
        {activeKeys.length > 0 && (
          <Button
            variant="outline"
            className="rounded-lg"
            onClick={handleClear}
          >
            <X className="h-3.5 w-3.5" /> Clear
          </Button>
        )}
      </div>

      {/* Search to add */}
      <div className="relative z-30 mt-5 max-w-xl">
        <label className="relative flex h-10 items-center gap-2.5 rounded-xl border border-border/80 bg-card px-3.5 focus-within:border-brand/60">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="sr-only">Search packages to compare</span>
          <input
            id="compare-search-input"
            aria-label="Search packages to add to comparison"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search packages to add…"
            autoComplete="off"
            className="h-full min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground/70"
          />
          {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-brand" />}
        </label>
        {suggestions && suggestions.items.length > 0 && (
          <div className="absolute left-0 z-50 mt-2 max-h-80 w-full overflow-y-auto rounded-xl border border-border/70 bg-popover shadow-xl">
            {suggestions.items.map((hit) => (
              <button
                key={hit.id}
                type="button"
                onClick={() => addColumn(hit.linkKey)}
                className="flex w-full items-center gap-2.5 border-b border-border/40 px-3.5 py-2.5 text-left transition-colors last:border-0 hover:bg-muted/40"
              >
                <KindBadge kind={hit.kind} />
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {displayPackageName(hit.name)}
                </span>
                <span className="max-w-[180px] truncate text-[11.5px] text-muted-foreground">
                  {hit.publisher.name}
                </span>
              </button>
            ))}
          </div>
        )}
        {suggestions && suggestions.items.length === 0 && search.trim().length >= 2 && (
          <p className="mt-2 text-[12.5px] text-muted-foreground">
            No matches for “{search.trim()}”.
          </p>
        )}
      </div>

      {/* Empty state */}
      {activeKeys.length === 0 && !loading && (
        <div className="mt-10 rounded-2xl border border-dashed border-border/70 p-10 sm:p-14 text-center">
          <GitCompareArrows className="mx-auto h-9 w-9 text-muted-foreground/40" />
          <p className="mt-4 text-[15px] font-medium">No packages selected yet.</p>
          <p className="mx-auto mt-1 max-w-[48ch] text-[13px] leading-relaxed text-muted-foreground">
            Add packages from any card&apos;s compare icon in Marketplace, search above, or try one of the popular comparisons below.
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <span className="text-[12px] font-medium text-muted-foreground mr-1">Popular Comparisons:</span>
            {[
              {
                label: "GitHub vs Firecrawl",
                keys: ["mcp:builtin:mcp-registry:io.github.github-github-mcp-server", "mcp:builtin:mcp-registry:io.github.firecrawl-firecrawl-mcp-server"],
              },
              {
                label: "PostgreSQL vs SQLite",
                keys: ["mcp:builtin:mcp-registry:io.github.ofershap-postgres", "mcp:builtin:mcp-registry:io.github.ofershap-sqlite"],
              },
              {
                label: "Claude API vs Security Skills",
                keys: ["askills-skill-claude-api", "knowledge-security-guidance"],
              },
            ].map((pair) => (
              <button
                key={pair.label}
                type="button"
                onClick={() => navigate(`#/compare?keys=${pair.keys.map(encodeURIComponent).join(",")}`)}
                className="rounded-lg border border-border/70 bg-card px-2.5 py-1 text-[11.5px] font-medium text-muted-foreground hover:border-brand/40 hover:text-brand transition-colors"
              >
                {pair.label}
              </button>
            ))}
          </div>

          <Button className="mt-6 rounded-xl" variant="outline" onClick={() => navigate(exploreHash({}))}>
            Go to Marketplace <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Loading */}
      {loading && activeKeys.length > 0 && (
        <div className="mt-8 flex items-center justify-center gap-2.5 py-20 text-[13.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-brand" /> Loading comparison…
        </div>
      )}

      {/* Error or missing keys */}
      {!loading && activeKeys.length > 0 && columns.length === 0 && (
        <div className="mt-8 rounded-2xl border border-border/70 bg-card p-8 text-center">
          <p className="text-[14px] font-medium">
            {error ? "Could not load the comparison." : "No matching packages were found for those keys."}
          </p>
          <p className="mt-1 text-[12.5px] text-muted-foreground">
            {error ? "Check the connection and try again." : "Try clearing the selection or searching for packages above."}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            {error && (
              <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
                Try again
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={handleClear}>
              Clear selection
            </Button>
          </div>
        </div>
      )}

      {/* Control bar */}
      {!loading && columns.length > 1 && (
        <div className="mt-6 flex items-center justify-between">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
            <input
              type="checkbox"
              checked={diffOnly}
              onChange={(e) => setDiffOnly(e.target.checked)}
              className="rounded border-border accent-brand"
            />
            <span>Show differences only</span>
          </label>
          <span className="text-[12px] text-muted-foreground">{columns.length} of 4 packages compared</span>
        </div>
      )}

      {/* Table */}
      {!loading && columns.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="mt-8 overflow-x-auto rounded-2xl border border-border/70 bg-card"
        >
          <table className="w-full table-fixed text-left text-[13px]">
            <thead>
              <tr className="border-b border-border/60">
                <th className="w-[130px] px-4 py-3 align-top text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  Attribute
                </th>
                {columns.map((column) => (
                  <th key={column.linkKey} className="min-w-[190px] px-4 py-3 align-top">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => navigate(`#/package/${encodeURIComponent(column.linkKey)}`)}
                          className="block truncate text-left text-[14.5px] font-semibold hover:text-brand"
                        >
                          {displayPackageName(column.name)}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <KindBadge kind={column.kind} />
                          {column.version && (
                            <span className="font-mono text-[10.5px] text-muted-foreground">
                              v{column.version}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${column.name} from comparison`}
                        onClick={() => removeColumn(column.linkKey)}
                        className="rounded-md p-1 text-muted-foreground/50 hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="align-top">
              <CompareRow label="Install">
                {columns.map((column) =>
                  column.installable ? (
                    <InstallBar
                      key={column.linkKey}
                      command={column.installCommand}
                      compact
                      className="min-w-0 max-w-full overflow-x-auto"
                    />
                  ) : (
                    <span
                      key={column.linkKey}
                      className="text-[12px] text-muted-foreground"
                    >
                      Not installable
                    </span>
                  ),
                )}
              </CompareRow>
              <CompareRow label="Score" diffOnly={diffOnly} values={columns.map((c) => c.rankScore)}>
                {columns.map((column) => (
                  <div key={column.linkKey} className="flex items-center gap-1.5">
                    <RankBadge score={column.rankScore} size="sm" />
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {column.rankScore ?? 0}/100
                    </span>
                  </div>
                ))}
              </CompareRow>
              <CompareRow label="Type Spec" diffOnly={diffOnly} values={columns.map((c) => c.typeSpecificHint)}>
                {columns.map((column) => (
                  <span
                    key={column.linkKey}
                    className="rounded bg-muted/30 px-2 py-1 font-mono text-[11px] text-foreground/90"
                  >
                    {column.typeSpecificHint || "—"}
                  </span>
                ))}
              </CompareRow>
              <CompareRow label="Availability" diffOnly={diffOnly} values={columns.map((c) => c.availabilityLabel)}>
                {columns.map((column) => (
                  <AvailabilityBadge
                    key={column.linkKey}
                    installable={column.installable}
                    label={column.availabilityLabel}
                  />
                ))}
              </CompareRow>
              <CompareRow label="Publisher" diffOnly={diffOnly} values={columns.map((c) => c.publisher)}>
                {columns.map((column) => (
                  <span key={column.linkKey} className="flex items-center gap-1.5 text-[12.5px]">
                    {column.publisherVerified && (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-brand" />
                    )}
                    <span className="truncate">{column.publisher}</span>
                  </span>
                ))}
              </CompareRow>
              <CompareRow label="Goal" diffOnly={diffOnly} values={columns.map((c) => c.goalLabel)}>
                {columns.map((column) => (
                  <span key={column.linkKey} className="text-[12.5px]">
                    {column.goalLabel || "—"}
                  </span>
                ))}
              </CompareRow>
              <CompareRow label="Category" diffOnly={diffOnly} values={columns.map((c) => c.category)}>
                {columns.map((column) => (
                  <span key={column.linkKey} className="text-[12.5px]">
                    {column.category || "—"}
                  </span>
                ))}
              </CompareRow>
              <CompareRow label="Transport" diffOnly={diffOnly} values={columns.map((c) => c.transport)}>
                {columns.map((column) => (
                  <code key={column.linkKey} className="font-mono text-[11.5px]">
                    {column.transport ?? "—"}
                  </code>
                ))}
              </CompareRow>
              <CompareRow label="Runtime" diffOnly={diffOnly} values={columns.map((c) => c.runtime)}>
                {columns.map((column) => (
                  <code key={column.linkKey} className="font-mono text-[11.5px]">
                    {column.runtime ?? "—"}
                  </code>
                ))}
              </CompareRow>
              <CompareRow
                label="Works with"
                diffOnly={diffOnly}
                values={columns.map((c) =>
                  c.hosts.length > 0
                    ? `${c.hosts.slice(0, 4).join(", ")}${c.hostCount > 4 ? ` +${c.hostCount - 4} more` : ""}`
                    : "No hosts (discovery-only)",
                )}
              >
                {columns.map((column) => (
                  <span key={column.linkKey} className="block text-[12px] leading-relaxed text-muted-foreground">
                    {column.hosts.length > 0
                      ? `${column.hosts.slice(0, 4).join(", ")}${column.hostCount > 4 ? ` +${column.hostCount - 4} more` : ""}`
                      : "No hosts (discovery-only)"}
                  </span>
                ))}
              </CompareRow>
              <CompareRow
                label="Source artifact"
                diffOnly={diffOnly}
                values={columns.map((c) => c.artifactRepo || "—")}
              >
                {columns.map((column) => (
                  <span key={column.linkKey} className="block text-[11.5px] leading-relaxed">
                    {column.artifactRepo ? (
                      <>
                        <a
                          href={column.artifactRepo}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-mono text-brand hover:underline"
                        >
                          {column.artifactRepo.replace(/^https:\/\/github\.com\//, "")}
                        </a>
                        {column.artifactRef && (
                          <span className="ml-1 font-mono text-muted-foreground">
                            @ {column.artifactRef}
                          </span>
                        )}
                        {column.pinned && (
                          <span className="mt-0.5 block text-[10.5px] text-brand">
                            pinned commit
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </span>
                ))}
              </CompareRow>
              <CompareRow label="Endpoint">
                {columns.map((column) =>
                  column.url && /^https?:\/\//i.test(column.url) ? (
                    <a
                      key={column.linkKey}
                      href={column.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block max-w-[180px] truncate font-mono text-[11px] text-brand hover:underline"
                    >
                      {column.url.replace(/^https?:\/\//, "")}
                    </a>
                  ) : (
                    <span key={column.linkKey} className="text-muted-foreground">
                      —
                    </span>
                  ),
                )}
              </CompareRow>
            </tbody>
          </table>
        </motion.div>
      )}

      {columns.length === 1 && !loading && (
        <p className="mt-4 text-center text-[12.5px] text-muted-foreground">
          Add at least one more package for the comparison to be useful — up to four fit.
        </p>
      )}
    </div>
  );
}

function CompareRow({
  label,
  children,
  diffOnly,
  values,
}: {
  label: string;
  children: React.ReactNode;
  diffOnly?: boolean;
  values?: any[];
}) {
  if (diffOnly && values && values.length > 1) {
    const first = JSON.stringify(values[0]);
    const allSame = values.every((v) => JSON.stringify(v) === first);
    if (allSame) return null;
  }
  return (
    <tr className="border-b border-border/40 last:border-0 hover:bg-muted/10">
      <th
        scope="row"
        className="px-4 py-3 text-left align-top text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
      >
        {label}
      </th>
      {React.Children.map(children, (child, i) => (
        <td key={i} className="px-4 py-3 align-top">
          {child}
        </td>
      ))}
    </tr>
  );
}
