"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { Bookmark, BookmarkCheck, Check, Copy, GitCompareArrows, Github, ShieldCheck, Star } from "lucide-react";

import { cn } from "@/lib/utils";
import { useApp } from "@/lib/litespm/router";
import { displayPackageName, formatFull, formatCompact } from "@/lib/litespm/format";
import { useWatchlist } from "@/lib/litespm/hooks";
import type { CatalogHit } from "@/lib/litespm/types";
import { shellArg } from "@/lib/litespm/shell";
import facts from "@/lib/litespm/site-facts.json";
import { NavLink } from "./nav-link";
import { AvailabilityBadge, KindBadge } from "./primitives";

const MAX_PREFETCH_CACHE = 100;
export const PACKAGE_DETAIL_PREFETCH_CACHE = new Map<string, unknown>();

function prefetchPackage(linkKey: string) {
  if (PACKAGE_DETAIL_PREFETCH_CACHE.has(linkKey)) return;
  fetch(`/api/litespm/package/${encodeURIComponent(linkKey)}`)
    .then((r) => (r.status === 404 ? null : r.json()))
    .then((data) => {
      if (data?.found && data.detail) {
        if (PACKAGE_DETAIL_PREFETCH_CACHE.size >= MAX_PREFETCH_CACHE) {
          const oldestKey = PACKAGE_DETAIL_PREFETCH_CACHE.keys().next().value;
          if (oldestKey !== undefined) PACKAGE_DETAIL_PREFETCH_CACHE.delete(oldestKey);
        }
        PACKAGE_DETAIL_PREFETCH_CACHE.set(linkKey, data);
      }
    })
    .catch(() => {});
}

/**
 * One catalog row, as a card. Everything on it is clickable through to the
 * entry page; the watch and compare controls stop propagation.
 */
export function PackageCard({
  hit,
  index = 0,
  compact,
}: {
  hit: CatalogHit;
  index?: number;
  compact?: boolean;
}) {
  const compareKeys = useApp((s) => s.compareKeys);
  const toggleCompare = useApp((s) => s.toggleCompare);
  const selectedAgent = useApp((s) => s.selectedAgent);
  const { isWatched, toggle } = useWatchlist();

  const href = selectedAgent
    ? `/package/${encodeURIComponent(hit.linkKey)}?agent=${encodeURIComponent(selectedAgent)}`
    : `/package/${encodeURIComponent(hit.linkKey)}`;
  const [copied, setCopied] = React.useState(false);
  const inCompare = compareKeys.includes(hit.linkKey);
  const watched = isWatched(hit.linkKey);
  const installCmd = selectedAgent
    ? `litespm install ${shellArg(shortId(hit))} --agent ${shellArg(selectedAgent)}`
    : `litespm install ${shellArg(shortId(hit))}`;
  const requiredPluginHost = getRequiredPluginHost(hit);
  const incompatibleAgent = Boolean(
    selectedAgent && requiredPluginHost && selectedAgent !== requiredPluginHost.id,
  );

  return (
    <motion.article
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, delay: Math.min(index, 6) * 0.025, ease: "easeOut" }}
      onMouseEnter={() => prefetchPackage(hit.linkKey)}
      className={cn(
        "group relative flex flex-col min-w-0 max-w-full overflow-hidden rounded-2xl border border-border/75 bg-card p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-brand/50 hover:shadow-[0_12px_28px_-14px_rgba(16,185,129,0.28)]",
        compact && "p-3.5",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <KindBadge kind={hit.kind} />
          <span
            title={hit.publisher.verified ? "Verified publisher" : undefined}
            className="inline-flex min-w-0 items-center gap-1 text-[11.5px] text-muted-foreground"
          >
            {hit.publisher.verified && (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brand" aria-label="Verified publisher" />
            )}
            <span className="truncate font-medium">{hit.publisher.name}</span>
          </span>
        </div>
        <div className="relative z-10 flex shrink-0 items-center gap-0.5">
          {typeof hit.stars === "number" && hit.stars > 0 && (
            <span
              title={`${formatFull(hit.stars)} GitHub stars`}
              className="mr-1 inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground"
            >
              <Star className="h-3 w-3 text-amber-500/80" /> {formatCompact(hit.stars)}
            </span>
          )}
          <div className={cn(
            "flex items-center gap-0.5 transition-opacity duration-150",
            inCompare || watched ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100",
          )}>
            {hit.repoUrl && (
              <a
                href={hit.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={`View source on GitHub: ${hit.repoUrl}`}
                aria-label={`View ${hit.name} source on GitHub`}
                className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-md p-1.5 text-muted-foreground/60 transition-colors hover:text-brand"
              >
                <Github className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              aria-label={inCompare ? `Remove ${hit.name} from compare` : `Add ${hit.name} to compare`}
              title={inCompare ? "Remove from compare" : "Add to compare"}
              onClick={(e) => {
                e.stopPropagation();
                toggleCompare(hit.linkKey);
              }}
              className={cn(
                "inline-flex min-h-7 min-w-7 items-center justify-center rounded-md p-1.5 transition-colors",
                inCompare
                  ? "text-brand"
                  : "text-muted-foreground/50 hover:text-foreground",
              )}
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label={watched ? `Unwatch ${hit.name}` : `Watch ${hit.name}`}
              title={watched ? "Remove from watchlist" : "Save to watchlist"}
              onClick={(e) => {
                e.stopPropagation();
                toggle({ linkKey: hit.linkKey, name: hit.name, kind: hit.kind });
              }}
              className={cn(
                "inline-flex min-h-7 min-w-7 items-center justify-center rounded-md p-1.5 transition-colors",
                watched ? "text-brand" : "text-muted-foreground/50 hover:text-foreground",
              )}
            >
              {watched ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      <h3 className="mt-2.5 truncate text-[15px] font-semibold tracking-tight">
        {/* Stretched link: the whole card is one real, keyboard-focusable
            anchor (right-click, open in new tab, copy link all work). The
            action buttons sit above it with `relative z-10`. */}
        <NavLink
          to={href}
          className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-offset-4"
        >
          {displayPackageName(hit.name)}
          <span className="sr-only"> — {hit.kind}</span>
        </NavLink>
      </h3>
      <p className="mt-1 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
        {hit.summary || "No summary published."}
      </p>

      <div className="mt-3 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <AvailabilityBadge installable={hit.installable} label={hit.installable ? "Installable" : "Discovery only"} />
          {hit.category && (
            <span className="truncate text-[11px] text-muted-foreground/85">
              {hit.category}
            </span>
          )}
        </div>
        {hit.installable && (
          <span
            className={cn(
              "shrink-0 font-mono text-[10.5px] font-medium whitespace-nowrap",
              incompatibleAgent ? "text-amber-500" : "text-brand",
            )}
          >
            {incompatibleAgent && requiredPluginHost
              ? `Requires ${requiredPluginHost.label}`
              : selectedAgent
              ? `Ready for ${selectedAgent}`
              : requiredPluginHost
              ? `${requiredPluginHost.label} only`
              : hit.kind === "skill"
              ? `${facts.skillTargets} skill targets`
              : hit.kind === "plugin"
              ? "Portable hosts"
              : hit.transport && hit.transport.toLowerCase() !== "stdio"
              ? `${facts.remoteHosts} remote hosts`
              : `${facts.hosts} hosts`}
          </span>
        )}
      </div>

      {hit.installable && incompatibleAgent && requiredPluginHost && (
        <div className="pointer-events-none mt-3 flex min-h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-600 dark:text-amber-300">
          <span className="truncate">Requires {requiredPluginHost.label}</span>
          <span className="shrink-0 font-mono text-[10.5px]">Open details →</span>
        </div>
      )}
      {hit.installable && !incompatibleAgent && (
        <button
          type="button"
          title={`Copy: ${installCmd}`}
          aria-label={`${installCmd} (${hit.name})`}
          onClick={() => {
            navigator.clipboard
              ?.writeText(installCmd)
              .then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              })
              .catch(() => {});
          }}
          className="relative z-10 mt-3 flex min-h-[34px] w-full items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5 text-left font-mono text-[11px] text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground"
        >
          <span className="min-w-0 truncate">
            <span className="text-brand">$</span> {installCmd}
          </span>
          {copied ? (
            <Check className="h-3.5 w-3.5 shrink-0 text-brand" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
          )}
          <span className="sr-only" role="status">{copied ? "Copied" : ""}</span>
        </button>
      )}
      {!hit.installable && (
        <div className="mt-3 flex items-center justify-between border-t border-border/50 pt-2.5 text-[11.5px]">
          <span className="text-muted-foreground">{hit.category ? hit.category : "Catalog entry"}</span>
          <span className="inline-flex items-center gap-1 font-medium text-muted-foreground transition-colors group-hover:text-brand">
            View details
          </span>
        </div>
      )}
    </motion.article>
  );
}

/** Detect host-specific plugins so cards never advertise an incompatible --agent flag. */
function getRequiredPluginHost(hit: CatalogHit): { id: string; label: string } | null {
  if (hit.kind !== "plugin") return null;
  const id = (hit.id || "").toLowerCase();
  const src = (hit.source || "").toLowerCase();
  if (
    id.startsWith("plugin:claude-") ||
    id.startsWith("plugin:knowledge-work:") ||
    src.includes("claude") ||
    src.includes("knowledge-work")
  ) {
    return { id: "claude-code", label: "Claude Code" };
  }
  if (id.startsWith("plugin:cursor-") || src.includes("cursor")) {
    return { id: "cursor", label: "Cursor" };
  }
  if (id.startsWith("plugin:openai-") || src.includes("openai")) {
    return { id: "codex", label: "Codex" };
  }
  return null;
}

/** Use canonical package id so copied install commands always match the CLI. */
function shortId(hit: CatalogHit): string {
  return hit.id || hit.linkKey;
}

export function formatHitCount(n: number): string {
  return formatFull(n);
}
