export function formatCompact(n: number): string {
  if (n >= 1_000_000) {
    const v = n / 1_000_000;
    return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}M`;
  }
  if (n >= 1_000) {
    const v = n / 1_000;
    return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}k`;
  }
  return String(n);
}

/**
 * Display a published version with exactly one leading "v".
 * Publishers disagree on whether the version includes the prefix (the
 * Grafana row publishes "v2.0.1"); normalising here keeps cards, detail
 * pages and spec fallbacks from drifting into "vv2.0.1".
 */
export function formatVersion(version: string | undefined | null): string {
  if (!version) return "";
  return version.startsWith("v") ? version : `v${version}`;
}

export function formatFull(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function installabilityLabel(value: string | undefined): string {
  switch (value) {
    case "metadata_verified":
      return "Ready to install";
    case "runtime_verified":
      return "Verified";
    case "litespm_tested":
      return "Tested";
    case "discovery_only":
      return "Reference only";
    default:
      return "Reference only";
  }
}

export function kindLabel(kind: string): string {
  if (kind === "mcp") return "MCP server";
  if (kind === "skill") return "Skill";
  if (kind === "plugin") return "Plugin";
  return kind;
}

export function kindColor(kind: string): string {
  if (kind === "mcp") return "amber";
  if (kind === "skill") return "emerald";
  if (kind === "plugin") return "violet";
  return "slate";
}

/** Words the catalog's title-casing mangles ("Claude Api", "Neon Ai Gateway"). */
const ACRONYMS: Record<string, string> = {
  Api: "API", Apis: "APIs", Ai: "AI", Mcp: "MCP", Llm: "LLM", Llms: "LLMs", Sdk: "SDK", Cli: "CLI",
  Ui: "UI", Ux: "UX", Pdf: "PDF", Docx: "DOCX", Xlsx: "XLSX", Pptx: "PPTX", Csv: "CSV", Json: "JSON",
  Sql: "SQL", Url: "URL", Http: "HTTP", Seo: "SEO", Aws: "AWS", Gcp: "GCP", Ide: "IDE", Css: "CSS",
  Html: "HTML", Rag: "RAG", Ocr: "OCR", Jwt: "JWT", Oauth: "OAuth", Graphql: "GraphQL", Devops: "DevOps",
};

/** A name that says nothing on its own once the namespace is gone. */
const GENERIC_NAME = /^(mcp|mcp[-_ ]?server|server|remote[-_ ]?mcp|api|official)$/i;

/** "com.cloudflare.mcp" → "Cloudflare", "io.github.acme" → "Acme". */
function brandOf(namespace: string): string {
  const parts = namespace.split(".").filter((p) => !/^(com|io|ai|dev|net|org|app|co|mcp|github|www)$/i.test(p));
  const word = parts[0] ?? namespace;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** Known brand casings that simple title-casing mangles. */
const BRAND_NAMES: Record<string, string> = {
  posthog: "PostHog",
  github: "GitHub",
  gitlab: "GitLab",
  openai: "OpenAI",
  postgresql: "PostgreSQL",
  postgres: "PostgreSQL",
  sqlite: "SQLite",
  mysql: "MySQL",
  mongodb: "MongoDB",
  graphql: "GraphQL",
  oauth: "OAuth",
  devops: "DevOps",
  playwright: "Playwright",
  firecrawl: "Firecrawl",
  browserbase: "Browserbase",
  context7: "Context7",
  grafana: "Grafana",
  supabase: "Supabase",
  cloudflare: "Cloudflare",
  vercel: "Vercel",
  nextjs: "Next.js",
  nodejs: "Node.js",
  typescript: "TypeScript",
  javascript: "JavaScript",
  figma: "Figma",
  notion: "Notion",
  linear: "Linear",
  sentry: "Sentry",
  datadog: "Datadog",
  exa: "Exa",
  tavily: "Tavily",
  elevenlabs: "ElevenLabs",
  stripe: "Stripe",
  shopify: "Shopify",
  slack: "Slack",
  jira: "Jira",
  confluence: "Confluence",
  vscode: "VS Code",
};

/**
 * Strip the reverse-DNS namespace the MCP registry puts in names
 * ("io.github.account/x", "com.vercel/vercel-mcp"), clean raw slug prefixes
 * ("mcp-server-browserbase", "mcp-grafana", "posthog"), and fix brand/acronym casing.
 */
export function displayPackageName(name: string): string {
  let out = name.replace(/^io\.github\.[^/]+\//i, "");
  const ns = out.match(/^((?:[a-z0-9-]+\.)+[a-z0-9-]+)\/(\S.*)$/i);
  if (ns) {
    const rest = ns[2].trim();
    const pretty = rest.toLowerCase().replace(/[-_]+/g, " ").replace(/\bmcp\b/g, "MCP").replace(/\b[a-z]/g, (c) => c.toUpperCase());
    out = GENERIC_NAME.test(rest) ? `${brandOf(ns[1])} ${pretty}` : rest;
  }
  // Humanize raw lowercase/kebab/snake slugs like "posthog", "mcp-grafana", "mcp-server-browserbase", "brave-search-mcp-server".
  if (/^[a-z0-9][a-z0-9._-]*$/.test(out)) {
    const stripped = out
      .replace(/^mcp[-_]server[-_]/i, "")
      .replace(/^mcp[-_]/i, "")
      .replace(/[-_]mcp[-_]server$/i, "")
      .replace(/[-_]mcp$/i, "")
      .replace(/[-_]server$/i, "");
    const base = stripped || out;
    out = base
      .split(/[-_]+/)
      .filter(Boolean)
      .map((token) => {
        const lower = token.toLowerCase();
        if (BRAND_NAMES[lower]) return BRAND_NAMES[lower];
        const titled = lower.charAt(0).toUpperCase() + lower.slice(1);
        return ACRONYMS[titled] ?? titled;
      })
      .join(" ");
  }
  return out
    .replace(/\b[A-Za-z0-9]+\b/g, (w) => BRAND_NAMES[w.toLowerCase()] ?? ACRONYMS[w] ?? w);
}

export type RankTier = "top" | "strong" | "solid";

/** Tier for the rank badge: top ≥ 70, strong ≥ 50, solid ≥ 32. */
export function rankTierOf(score: number | undefined): RankTier | null {
  if (score === undefined) return null;
  if (score >= 70) return "top";
  if (score >= 50) return "strong";
  if (score >= 32) return "solid";
  return null;
}

export const RANK_TIER_META: Record<RankTier, { label: string; className: string }> = {
  top: {
    label: "Top rated",
    className: "border-brand/50 bg-brand-soft text-brand",
  },
  strong: {
    label: "Strong record",
    className: "border-brand/30 bg-brand-soft/60 text-brand/90",
  },
  solid: {
    label: "Solid record",
    className: "border-border/60 bg-muted/40 text-muted-foreground",
  },
};

/** The transparent scoring explanation, shown as a tooltip. */
export const RANK_EXPLAINER =
  "LiteSPM Score (0–100) — an editorial reputation model: recognition of the tool in the agent ecosystem (0–35 — official MCP references, top-vendor servers, Anthropic's official skills), vendor authority — first-party publishers like Microsoft, Anthropic or Supabase (0–18), proven installability — tested beats verified beats claimed (0–15), record completeness (0–12), description substance (0–5), and GitHub stars when a source publishes them (0–15, log scale). Exactly sums to 100. Spam and parse-artifact records are penalized. Result lists put installable listings first, then discovery-only ones, each in score order.";
