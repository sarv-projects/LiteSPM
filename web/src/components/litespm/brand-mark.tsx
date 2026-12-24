"use client";

import * as React from "react";

import brandLogos from "@/../data/brand-logos.json";

const LOGOS = brandLogos as Record<string, { src: string; aspect: number; square: boolean }>;

/** White-on-transparent SVGs that need a dark badge in light mode so they never appear blank. */
const LIGHT_ON_TRANSPARENT_IDS = new Set([
  "openhands",
  "antigravity",
  "antigravity-cli",
  "rovodev",
  "bob",
  "firebender",
  "junie",
]);

const LOGO_ALIASES: Record<string, string> = {
  "claude-desktop": "claude-code",
};

function monogramFor(name: string): string {
  const words = name
    .replace(/\([^)]*\)/g, " ")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0].charAt(0)}${words[1].charAt(0)}`.toUpperCase();
  }
  const single = words[0] ?? name.replace(/[^A-Za-z0-9]/g, "");
  return (single.slice(0, 2) || "A").toUpperCase();
}

/**
 * An agent's mark: the vendor logo when we hold one, a clean monogram
 * otherwise. `id` accepts registry ids ("claude-code") or display names
 * ("Claude Code") — resolved loosely against the logo index.
 */
export function BrandMark({
  id,
  name,
  size = "md",
  className,
}: {
  id?: string;
  name: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [id]);

  const resolved = React.useMemo(() => {
    if (!id) return undefined;
    const rawKey = id.trim().toLowerCase();
    const dashed = rawKey.replace(/[\s_]+/g, "-");
    const compact = rawKey.replace(/-|\s+/g, "");
    const aliased = LOGO_ALIASES[rawKey] ?? LOGO_ALIASES[dashed];
    const matchKey =
      (LOGOS[rawKey] && rawKey) ||
      (LOGOS[dashed] && dashed) ||
      (LOGOS[compact] && compact) ||
      (aliased && LOGOS[aliased] ? aliased : undefined);
    if (!matchKey) return undefined;
    return { key: matchKey, logo: LOGOS[matchKey] };
  }, [id]);

  const dims =
    size === "sm" ? "h-8 w-8 text-[11.5px]" : size === "lg" ? "h-14 w-14 text-[18px]" : "h-11 w-11 text-[14px]";

  if (resolved && !failed) {
    const needsDarkPlate = LIGHT_ON_TRANSPARENT_IDS.has(resolved.key);
    return (
      <span
        aria-hidden="true"
        className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl border p-1.5 ${
          needsDarkPlate
            ? "border-zinc-800 bg-zinc-900"
            : "border-border/60 bg-background"
        } ${dims} ${className ?? ""}`}
      >
        <img
          src={resolved.logo.src}
          alt={`${name} logo`}
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      </span>
    );
  }

  const monogram = monogramFor(name);
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-xl border border-brand/25 bg-brand-soft/70 font-mono font-semibold tracking-tight text-brand ${dims} ${className ?? ""}`}
    >
      {monogram}
    </span>
  );
}
