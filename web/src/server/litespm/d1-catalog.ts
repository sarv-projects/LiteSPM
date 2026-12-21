import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { CatalogFacets, CatalogHit, CatalogListResponse, CatalogQuery } from "./search";
import type { Listing } from "./types";
import { readLocalOrAssetJson } from "./assets";
import { GOAL_LABELS } from "./taxonomy";
import { resolveHostId } from "./identity";
import { shellArg } from "../../lib/litespm/shell";
import siteFacts from "../../lib/litespm/site-facts.json";

async function getUniqueListingsCount(): Promise<number> {
  const preCounts = await readPrecomputedJson<{ uniqueListings?: number }>("counts.json");
  if (preCounts && typeof preCounts.uniqueListings === "number") {
    return preCounts.uniqueListings;
  }
  return siteFacts.listings;
}

interface D1PreparedStatement {
  bind: (...values: unknown[]) => D1PreparedStatement;
  all: <T = Record<string, unknown>>() => Promise<{ results: T[] }>;
  first: <T = Record<string, unknown>>() => Promise<T | null>;
  run: () => Promise<unknown>;
}

interface D1Binding {
  prepare: (query: string) => D1PreparedStatement;
}

export function getD1(): D1Binding | undefined {
  try {
    const ctx = getCloudflareContext();
    const env = ctx?.env as { litespm_db?: D1Binding } | undefined;
    return env?.litespm_db;
  } catch {
    return undefined;
  }
}

export function isCloudflareWorkersRuntime(): boolean {
  try {
    const ctx = getCloudflareContext();
    return Boolean((ctx?.env as { ASSETS?: unknown; litespm_db?: unknown } | undefined)?.ASSETS);
  } catch {
    return false;
  }
}

export async function readPrecomputedJson<T>(name: string): Promise<T | null> {
  if (!isCloudflareWorkersRuntime()) return null;
  try {
    return await readLocalOrAssetJson<T>(`data/precomputed/${name}`);
  } catch {
    return null;
  }
}

const EMPTY_FACETS: CatalogFacets = {
  kinds: [],
  goals: [],
  categories: [],
  sources: [],
  publishers: [],
  installability: [],
  transports: [],
  hosts: [],
};

const D1_CACHE = new Map<string, { ts: number; data: CatalogListResponse }>();
const D1_CACHE_TTL_MS = 5 * 60_000;

function d1CacheKey(query: CatalogQuery): string {
  return JSON.stringify({
    q: query.q ?? "",
    kind: query.kind ?? "",
    goal: query.goal ?? "",
    category: query.category ?? "",
    source: query.source ?? "",
    publisher: query.publisher ?? "",
    installability: query.installability ?? "",
    transport: query.transport ?? "",
    host: query.host ?? "",
    installable: query.installable ?? "",
    sort: query.sort ?? "",
    page: query.page ?? 1,
    pageSize: query.pageSize ?? 24,
    facets: query.facets ?? true,
    match: query.match ?? "all",
  });
}

function getCachedD1(key: string): CatalogListResponse | null {
  const hit = D1_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > D1_CACHE_TTL_MS) {
    D1_CACHE.delete(key);
    return null;
  }
  return hit.data;
}

function setCachedD1(key: string, data: CatalogListResponse): void {
  if (D1_CACHE.size >= 80) {
    const oldest = D1_CACHE.keys().next().value;
    if (oldest) D1_CACHE.delete(oldest);
  }
  D1_CACHE.set(key, { ts: Date.now(), data });
}

const CONVERSATIONAL_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "better", "by", "can", "do",
  "find", "for", "from", "get", "give", "good", "help", "how", "i", "in",
  "into", "is", "it", "let", "make", "me", "my", "need", "of", "on", "or",
  "read", "show", "some", "that", "the", "to", "use", "using", "want", "with",
  "you", "your",
]);

const GENERIC_NOUN_STOP_WORDS = new Set([
  "add", "agent", "agents", "ai", "assistant", "assistants", "capability",
  "capabilities", "mcp", "mcps", "plugin", "plugins", "server", "servers",
  "skill", "skills", "tool", "tools",
]);

const SEARCH_SYNONYMS: Record<string, string[]> = {
  academic: ["academic", "arxiv", "paper", "scholar", "research"],
  audit: ["audit", "auditing", "security", "semgrep", "vulnerability"],
  auditing: ["auditing", "audit", "security", "semgrep", "vulnerability"],
  browse: ["browse", "browser", "web", "fetch", "playwright", "firecrawl"],
  code: ["code", "coding", "developer", "github", "git"],
  coding: ["coding", "code", "developer", "github", "git"],
  database: ["database", "postgres", "sqlite", "mysql", "supabase", "neon", "sql"],
  db: ["database", "postgres", "sqlite", "mysql", "supabase", "neon"],
  design: ["design", "ui", "ux", "figma", "css", "tailwind"],
  frontend: ["frontend", "react", "nextjs", "tailwind", "css", "ui"],
  internet: ["internet", "web", "browser", "fetch", "playwright", "search"],
  paper: ["paper", "papers", "arxiv", "academic", "research", "scholar"],
  papers: ["papers", "paper", "arxiv", "academic", "research", "scholar"],
  pdf: ["pdf", "pdfs", "document", "pypdf"],
  pdfs: ["pdfs", "pdf", "document"],
  read: ["read", "reader", "extract", "parse", "analyze", "ocr", "pypdf"],
  create: ["create", "generate", "writer", "export", "builder"],
  ocr: ["ocr", "scan", "vision", "extract"],
  tables: ["tables", "table", "csv", "spreadsheet", "extract"],
  research: ["research", "arxiv", "paper", "scholar", "search"],
  security: ["security", "audit", "auditing", "semgrep", "vulnerability"],
};

function ftsTokens(q: string): string[] {
  const raw = (q.trim().toLowerCase().match(/[a-z0-9_]+/g) ?? []).slice(0, 12);
  const withoutConv = raw.filter((t) => !CONVERSATIONAL_STOP_WORDS.has(t));
  const contentOnly = withoutConv.filter((t) => !GENERIC_NOUN_STOP_WORDS.has(t));
  const chosen = contentOnly.length > 0 ? contentOnly : withoutConv.length > 0 ? withoutConv : raw;
  return chosen.slice(0, 6);
}

function expandTokenGroup(token: string): string {
  const variants = new Set<string>([token]);
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    variants.add(token.slice(0, -1));
  }
  for (const syn of SEARCH_SYNONYMS[token] ?? []) {
    variants.add(syn);
  }
  const safe = Array.from(variants).filter((v) => /^[a-z0-9_]+$/.test(v));
  if (safe.length === 1) return `"${safe[0]}"*`;
  return `(${safe.map((v) => `"${v}"*`).join(" OR ")})`;
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    let diff = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (diff === -1) {
        diff = i;
      } else {
        // Allow one adjacent transposition (e.g. gihtub <-> github)
        return (
          i === diff + 1 &&
          a[diff] === b[i] &&
          a[i] === b[diff] &&
          a.slice(i + 1) === b.slice(i + 1)
        );
      }
    }
    return true;
  }
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  let si = 0;
  let li = 0;
  let skipped = false;
  while (si < shorter.length && li < longer.length) {
    if (shorter[si] === longer[li]) {
      si++;
      li++;
    } else if (!skipped) {
      skipped = true;
      li++;
    } else {
      return false;
    }
  }
  return true;
}

function buildWhere(
  query: CatalogQuery,
  alias = "c",
): { sql: string; params: unknown[]; ftsQuery: string | null; ftsFallbackQuery: string | null; singleRawToken: string | null; impossible: boolean } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  let impossible = false;

  if (query.kind && query.kind !== "all") {
    clauses.push(`${alias}."kind" = ?`);
    params.push(query.kind);
  }
  if (query.goal) {
    clauses.push(`${alias}."goal" = ?`);
    params.push(query.goal);
  }
  if (query.category) {
    clauses.push(`${alias}."category" = ?`);
    params.push(query.category);
  }
  if (query.source) {
    clauses.push(`${alias}."source" = ?`);
    params.push(query.source);
  }
  if (query.publisher) {
    clauses.push(`lower(${alias}."publisherName") = ?`);
    params.push(query.publisher.trim().toLowerCase());
  }
  if (query.installability) {
    clauses.push(`${alias}."installability" = ?`);
    params.push(query.installability);
  }
  if (query.transport) {
    clauses.push(`${alias}."transport" = ?`);
    params.push(query.transport);
  }
  if (query.installable === "1" || query.installable === "true") {
    clauses.push(`${alias}."installable" = 1`);
  }
  if (query.host) {
    const hostId = resolveHostId(query.host);
    if (!hostId) {
      impossible = true;
    } else {
      clauses.push(`${alias}."hostsCsv" LIKE ? ESCAPE '\\'`);
      params.push(`%,${escapeLike(hostId)},%`);
    }
  }

  let ftsQuery: string | null = null;
  let ftsFallbackQuery: string | null = null;
  const rawTrimmed = query.q?.trim() ?? "";
  const hasSpaces = /\s/.test(rawTrimmed);
  const tokens = rawTrimmed ? ftsTokens(rawTrimmed) : [];
  if (tokens.length > 0) {
    const groups = tokens.map(expandTokenGroup);
    const joiner = query.match === "any" ? " OR " : " AND ";
    ftsQuery = groups.join(joiner);
    // Only fall back to OR for natural-language multi-word phrases (not hyphenated IDs like zzzz-litespm-no-package-8828).
    if (query.match !== "any" && hasSpaces && tokens.length >= 2 && tokens.length <= 4) {
      ftsFallbackQuery = groups.join(" OR ");
    }
  }
  const singleRawToken = tokens.length === 1 && tokens[0].length >= 4 ? tokens[0] : null;

  return {
    sql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    params,
    ftsQuery,
    ftsFallbackQuery,
    singleRawToken,
    impossible,
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

function detectKindIntent(q: string | undefined, explicitKind: string | undefined): "mcp" | "skill" | "plugin" | null {
  if (!q || (explicitKind && explicitKind !== "all")) return null;
  const raw = q.trim().toLowerCase().match(/[a-z0-9_]+/g) ?? [];
  const hasMcp = raw.some((t) => t === "mcp" || t === "mcps" || t === "server" || t === "servers");
  const hasSkill = raw.some((t) => t === "skill" || t === "skills");
  const hasPlugin = raw.some((t) => t === "plugin" || t === "plugins");
  const count = Number(hasMcp) + Number(hasSkill) + Number(hasPlugin);
  if (count !== 1) return null;
  if (hasMcp) return "mcp";
  if (hasSkill) return "skill";
  return "plugin";
}

function extractCoreSlug(q: string | undefined): string | null {
  if (!q) return null;
  const trimmed = q.trim().toLowerCase();
  if (/^[a-z0-9._-]+$/.test(trimmed)) return trimmed;
  const tokens = ftsTokens(trimmed);
  if (tokens.length === 1 && tokens[0].length >= 2) return tokens[0];
  return null;
}

function dedupeSearchHits(items: CatalogHit[]): CatalogHit[] {
  const seenName = new Set<string>();
  const seenRepo = new Set<string>();
  const out: CatalogHit[] = [];
  for (const item of items) {
    const normName = item.name.toLowerCase().replace(/[^a-z0-9]/g, "");
    const nameKey = normName ? `${item.kind}:${normName}` : "";
    const rawRepo = (item.repoUrl ?? "").trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
    const isSubpath = rawRepo.includes("/tree/") || rawRepo.includes("/blob/");
    const repoKey = rawRepo && !isSubpath ? `${item.kind}:${rawRepo}` : "";
    if (nameKey && seenName.has(nameKey)) continue;
    if (repoKey && seenRepo.has(repoKey)) continue;
    if (nameKey) seenName.add(nameKey);
    if (repoKey) seenRepo.add(repoKey);
    out.push(item);
  }
  return out;
}

function orderBySql(
  sort: CatalogQuery["sort"],
  hasFts: boolean,
  allowTestSpam = false,
  exactSlug: string | null = null,
  readPdfIntent = false,
  preferredKind: "mcp" | "skill" | "plugin" | null = null,
): { sql: string; params: unknown[] } {
  const spamPenalty = allowTestSpam
    ? ""
    : `CASE WHEN (lower(c."name") LIKE '%\\_test\\_mcp%' ESCAPE '\\' OR lower(c."name") LIKE '%my\\_test%' ESCAPE '\\' OR lower(c."name") LIKE '%-test\\_m%' ESCAPE '\\' OR lower(c."id") LIKE '%badroobot%') THEN 1 ELSE 0 END ASC, `;
  const orderParams: unknown[] = [];

  let kindBoost = "";
  if (preferredKind) {
    kindBoost = `CASE WHEN c."kind" = ? THEN 0 ELSE 1 END ASC, `;
    orderParams.push(preferredKind);
  }

  // Discount stars inherited from mega-monorepo subpaths (/tree/, awesome-list-claim)
  // so a single skill inside an 80k-star templates repo does not outrank standalone official tools.
  const effectiveStars = `CASE WHEN c."hitJson" LIKE '%/tree/%' OR c."hitJson" LIKE '%awesome-list-claim%' THEN (COALESCE(c."stars", 0) / 20) ELSE COALESCE(c."stars", 0) END`;

  let exactBoost = "";
  let exactTiebreak = "";
  if (exactSlug) {
    const escaped = escapeLike(exactSlug);
    const mcpName = `${exactSlug} mcp`;
    const mcpSlug = `${exactSlug}-mcp`;
    const mcpServerSlug = `${exactSlug}-mcp-server`;
    const exactMatchCond = `(lower(c."name") = ? OR lower(c."slug") = ? OR lower(c."name") = ? OR lower(c."slug") = ? OR lower(c."slug") = ?)`;
    exactBoost =
      `CASE ` +
      `WHEN ${exactMatchCond} AND (lower(c."publisherName") = ? OR c."rankScore" >= 75) THEN 0 ` +
      `WHEN ${exactMatchCond} OR lower(c."publisherName") = ? THEN 1 ` +
      `WHEN lower(c."name") LIKE ? ESCAPE '\\' OR lower(c."id") LIKE ? ESCAPE '\\' OR lower(c."id") LIKE ? ESCAPE '\\' OR lower(c."id") LIKE ? ESCAPE '\\' THEN 2 ` +
      `ELSE 3 END ASC, `;
    orderParams.push(
      exactSlug, exactSlug, mcpName, mcpSlug, mcpServerSlug, exactSlug,
      exactSlug, exactSlug, mcpName, mcpSlug, mcpServerSlug, exactSlug,
      `${escaped}%`, `%:${escaped}-%`, `%-${escaped}-mcp-server`, `%:${escaped}`,
    );
    exactTiebreak =
      `CASE WHEN ${exactMatchCond} OR lower(c."publisherName") = ? THEN -c."rankScore" ELSE 0 END ASC, ` +
      `CASE WHEN ${exactMatchCond} OR lower(c."publisherName") = ? THEN -(${effectiveStars}) ELSE 0 END ASC, `;
    orderParams.push(
      exactSlug, exactSlug, mcpName, mcpSlug, mcpServerSlug, exactSlug,
      exactSlug, exactSlug, mcpName, mcpSlug, mcpServerSlug, exactSlug,
    );
  }
  const pdfReadBoost = readPdfIntent
    ? `CASE WHEN (lower(c."name") || ' ' || lower(c."hitJson")) LIKE '%extract%' OR (lower(c."name") || ' ' || lower(c."hitJson")) LIKE '%ocr%' OR (lower(c."name") || ' ' || lower(c."hitJson")) LIKE '%read%' THEN 0 WHEN (lower(c."name") || ' ' || lower(c."hitJson")) LIKE '%html%' OR (lower(c."name") || ' ' || lower(c."hitJson")) LIKE '%generat%' THEN 2 ELSE 1 END ASC, `
    : "";
  switch (sort) {
    case "name":
      return { sql: `ORDER BY c."name" COLLATE NOCASE ASC`, params: [] };
    case "kind":
      return { sql: `ORDER BY CASE c."kind" WHEN 'mcp' THEN 0 WHEN 'skill' THEN 1 ELSE 2 END ASC, c."name" COLLATE NOCASE ASC`, params: [] };
    case "publisher":
      return { sql: `ORDER BY c."publisherName" COLLATE NOCASE ASC, c."name" COLLATE NOCASE ASC`, params: [] };
    case "stars":
      return { sql: `ORDER BY c."installable" DESC, ${spamPenalty}${kindBoost}COALESCE(c."stars", 0) DESC, c."rankScore" DESC, c."name" COLLATE NOCASE ASC`, params: preferredKind ? [preferredKind] : [] };
    case "rank":
      return { sql: `ORDER BY c."installable" DESC, ${spamPenalty}${kindBoost}${exactBoost}${pdfReadBoost}c."rankScore" DESC, ${effectiveStars} DESC, c."name" COLLATE NOCASE ASC`, params: orderParams.slice(0, orderParams.length - (exactSlug ? 12 : 0)) };
    default:
      return hasFts
        ? { sql: `ORDER BY c."installable" DESC, ${spamPenalty}${kindBoost}${exactBoost}${exactTiebreak}${pdfReadBoost}bm25(CatalogFts, 4.0, 2.5, 2.0, 1.2, 1.5, 1.0) ASC, c."rankScore" DESC, ${effectiveStars} DESC`, params: orderParams }
        : { sql: `ORDER BY c."installable" DESC, ${spamPenalty}${kindBoost}${exactBoost}${pdfReadBoost}c."rankScore" DESC, ${effectiveStars} DESC, c."name" COLLATE NOCASE ASC`, params: orderParams.slice(0, orderParams.length - (exactSlug ? 12 : 0)) };
  }
}

export async function searchCatalogD1(query: CatalogQuery): Promise<CatalogListResponse | null> {
  const db = getD1();
  if (!db) return null;

  const cKey = d1CacheKey(query);
  const cached = getCachedD1(cKey);
  if (cached) return cached;

  try {
    return await executeD1Search(db, cKey, query);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("D1_ERROR") || msg.includes("row read limit")) {
      const degraded = await fallbackBundleSearch(query);
      if (degraded) return degraded;
    }
    throw err;
  }
}

async function fallbackBundleSearch(query: CatalogQuery): Promise<CatalogListResponse | null> {
  const bundlesDoc = await readPrecomputedJson<{
    bundles?: Array<{
      items?: Array<{
        id: string;
        linkKey: string;
        name: string;
        kind: Listing["kind"];
        summary?: string;
        publisher?: string;
        installable?: boolean;
        hostIds?: string[];
      }>;
    }>;
  }>("bundles.json");
  if (!bundlesDoc?.bundles?.length) return null;

  const byId = new Map<string, CatalogHit>();
  const hostIdsById = new Map<string, string[]>();
  for (const b of bundlesDoc.bundles) {
    for (const item of b.items ?? []) {
      if (byId.has(item.id)) continue;
      if (item.hostIds?.length) {
        hostIdsById.set(item.id, item.hostIds);
      }
      byId.set(item.id, {
        id: item.id,
        linkKey: item.linkKey,
        name: item.name,
        slug: item.linkKey,
        kind: item.kind,
        summary: item.summary ?? "",
        category: "",
        goal: "developer",
        publisher: { name: item.publisher || "community", verified: false, url: undefined },
        installability: item.installable ? "metadata_verified" : "discovery_only",
        installable: Boolean(item.installable),
        transport: null,
        runtime: null,
        url: null,
        version: null,
        stars: null,
        rankScore: 50,
        command: null,
        args: null,
        installHint: `litespm install ${shellArg(item.id)}`,
        repoUrl: null,
        sourceType: "website",
      });
    }
  }

  let items = Array.from(byId.values());
  if (query.kind && query.kind !== "all") {
    items = items.filter((i) => i.kind === query.kind);
  }
  if (query.installable === "1" || query.installable === "true") {
    items = items.filter((i) => i.installable);
  }
  if (query.publisher) {
    const pub = query.publisher.trim().toLowerCase();
    if (pub) {
      items = items.filter((i) => i.publisher.name.toLowerCase() === pub);
    }
  }
  if (query.host) {
    const rawHost = query.host.trim();
    const hostId = resolveHostId(rawHost);
    const target = (hostId ?? rawHost).toLowerCase();
    if (target) {
      items = items.filter((i) => {
        const ids = hostIdsById.get(i.id);
        if (!ids || ids.length === 0) return false;
        return ids.some((id) => id.toLowerCase() === target);
      });
    }
  }
  if (query.q) {
    const terms = ftsTokens(query.q);
    if (terms.length > 0) {
      items = items.filter((i) => {
        const hay = `${i.name} ${i.summary} ${i.id} ${i.publisher.name}`.toLowerCase();
        return terms.some((t) => hay.includes(t));
      });
    }
  }
  const pageSize = Math.max(1, Math.min(100, query.pageSize ?? 24));
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, query.page ?? 1));
  const offset = (page - 1) * pageSize;
  const [facets, uniqueListings] = await Promise.all([
    readPrecomputedJson<CatalogFacets>("facets.json"),
    getUniqueListingsCount(),
  ]);

  return {
    total,
    uniqueListings,
    page,
    pageSize,
    pageCount,
    items: query.facets === "only" ? [] : items.slice(offset, offset + pageSize),
    facets: facets ?? EMPTY_FACETS,
  };
}

async function executeD1Search(db: D1Binding, cKey: string, query: CatalogQuery): Promise<CatalogListResponse> {

  const pageSize = Math.max(1, Math.min(100, query.pageSize ?? 24));
  const { sql: whereSql, params, ftsQuery, ftsFallbackQuery, singleRawToken, impossible } = buildWhere(query, "c");
  const uniqueListings = await getUniqueListingsCount();

  if (impossible) {
    const out: CatalogListResponse = {
      total: 0,
      uniqueListings,
      page: 1,
      pageSize,
      pageCount: 1,
      items: [],
      facets: EMPTY_FACETS,
    };
    setCachedD1(cKey, out);
    return out;
  }

  const makeFromWhere = (activeFts: string | null) => ({
    activeFts,
    fromSql: activeFts
      ? `FROM "CatalogFts" f JOIN "CatalogListing" c ON c."id" = f."id"`
      : `FROM "CatalogListing" c`,
    fullWhere: activeFts
      ? (whereSql ? `${whereSql} AND "CatalogFts" MATCH ?` : `WHERE "CatalogFts" MATCH ?`)
      : whereSql,
    fullParams: activeFts ? [...params, activeFts] : params,
  });

  let ctx = makeFromWhere(ftsQuery);
  let total = 0;
  if (!ftsQuery && !whereSql) {
    const preCounts = await readPrecomputedJson<{ distinctTools?: number; uniqueListings?: number }>("counts.json");
    if (preCounts && typeof preCounts.distinctTools === "number") {
      total = preCounts.distinctTools;
    }
  }
  if (total === 0) {
    const countRow = await db
      .prepare(`SELECT COUNT(DISTINCT c."dk") AS cnt ${ctx.fromSql} ${ctx.fullWhere}`)
      .bind(...ctx.fullParams)
      .first<{ cnt: number }>();
    total = countRow?.cnt ?? 0;
  }

  if (total === 0 && ftsFallbackQuery && ftsFallbackQuery !== ftsQuery) {
    const fallbackCtx = makeFromWhere(ftsFallbackQuery);
    const fbCount = await db
      .prepare(`SELECT COUNT(DISTINCT c."dk") AS cnt ${fallbackCtx.fromSql} ${fallbackCtx.fullWhere}`)
      .bind(...fallbackCtx.fullParams)
      .first<{ cnt: number }>();
    if ((fbCount?.cnt ?? 0) > 0) {
      ctx = fallbackCtx;
      total = fbCount?.cnt ?? 0;
    }
  }

  if (total === 0 && singleRawToken) {
    const prefixPat = `${escapeLike(singleRawToken.slice(0, 2))}%`;
    const suffixPat = `%${escapeLike(singleRawToken.slice(-3))}`;
    const typoWhere = whereSql
      ? `${whereSql} AND (lower(c."name") LIKE ? ESCAPE '\\' OR lower(c."slug") LIKE ? ESCAPE '\\' OR lower(c."name") LIKE ? ESCAPE '\\' OR lower(c."slug") LIKE ? ESCAPE '\\')`
      : `WHERE (lower(c."name") LIKE ? ESCAPE '\\' OR lower(c."slug") LIKE ? ESCAPE '\\' OR lower(c."name") LIKE ? ESCAPE '\\' OR lower(c."slug") LIKE ? ESCAPE '\\')`;
    const candidates = await db
      .prepare(`SELECT c."dk", c."name", c."slug", c."hitJson" FROM "CatalogListing" c ${typoWhere} ORDER BY c."installable" DESC, c."rankScore" DESC LIMIT 200`)
      .bind(...params, prefixPat, prefixPat, suffixPat, suffixPat)
      .all<{ dk: string; name: string; slug: string; hitJson: string }>();
    const seenDk = new Set<string>();
    const rawMatched: CatalogHit[] = [];
    for (const r of candidates.results) {
      if (seenDk.has(r.dk)) continue;
      const words = `${r.name} ${r.slug}`.toLowerCase().match(/[a-z0-9]+/g) ?? [];
      if (!words.some((w) => editDistanceAtMost1(singleRawToken, w))) continue;
      seenDk.add(r.dk);
      rawMatched.push(JSON.parse(r.hitJson) as CatalogHit);
    }
    const matched = dedupeSearchHits(rawMatched);
    if (matched.length > 0) {
      const typoTotal = matched.length;
      const pageCount = Math.max(1, Math.ceil(typoTotal / pageSize));
      const page = Math.min(pageCount, Math.max(1, query.page ?? 1));
      const offset = (page - 1) * pageSize;
      return {
        total: typoTotal,
        uniqueListings,
        page,
        pageSize,
        pageCount,
        items: query.facets === "only" ? [] : matched.slice(offset, offset + pageSize),
        facets: EMPTY_FACETS,
      };
    }
  }

  const { activeFts, fromSql, fullWhere, fullParams } = ctx;

  let facets: CatalogFacets = EMPTY_FACETS;
  if (query.facets !== false) {
    const isUnfiltered = !activeFts && !whereSql;
    if (isUnfiltered) {
      const pre = await readPrecomputedJson<CatalogFacets>("facets.json");
      if (pre) facets = pre;
    } else {
      type FacetRow = { k: string | null; cnt: number };
      const groupQuery = (col: string, limit?: number) =>
        db
          .prepare(
            `SELECT c."${col}" AS k, COUNT(DISTINCT c."dk") AS cnt ${fromSql} ${fullWhere} GROUP BY c."${col}" ORDER BY cnt DESC${limit ? ` LIMIT ${limit}` : ""}`,
          )
          .bind(...fullParams)
          .all<FacetRow>();

      const [
        kindsRes,
        goalsRes,
        categoriesRes,
        sourcesRes,
        publishersRes,
        installabilityRes,
        transportsRes,
        preFacets,
      ] = await Promise.all([
        groupQuery("kind"),
        groupQuery("goal"),
        groupQuery("category", 25),
        groupQuery("source", 50),
        groupQuery("publisherName", 25),
        groupQuery("installability"),
        groupQuery("transport"),
        readPrecomputedJson<CatalogFacets>("facets.json"),
      ]);

      const toEntries = (rows: FacetRow[], limit = 50): Array<[string, number]> =>
        rows
          .filter((r): r is { k: string; cnt: number } => Boolean(r.k))
          .slice(0, limit)
          .map((r) => [r.k, r.cnt]);

      facets = {
        kinds: toEntries(kindsRes.results),
        goals: toEntries(goalsRes.results).map(([id, count]) => ({
          id,
          label: GOAL_LABELS[id] ?? id,
          count,
        })),
        categories: toEntries(categoriesRes.results, 20),
        sources: toEntries(sourcesRes.results),
        publishers: toEntries(publishersRes.results, 20),
        installability: toEntries(installabilityRes.results),
        transports: toEntries(transportsRes.results),
        hosts: preFacets?.hosts ?? [],
      };
    }
  }

  if (query.facets === "only") {
    const out: CatalogListResponse = {
      total,
      uniqueListings,
      page: 1,
      pageSize,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      items: [],
      facets,
    };
    setCachedD1(cKey, out);
    return out;
  }

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pageCount, Math.max(1, query.page ?? 1));
  const offset = (page - 1) * pageSize;

  const allowTestSpam = Boolean(query.q && /\b(test|hello)\b/i.test(query.q));
  const exactSlug = extractCoreSlug(query.q);
  const preferredKind = detectKindIntent(query.q, query.kind);
  const readPdfIntent = Boolean(query.q && /\bread\b.*\bpdfs?\b|\bpdfs?\b.*\bread\b/i.test(query.q));
  const order = orderBySql(query.sort, Boolean(activeFts), allowTestSpam, exactSlug, readPdfIntent, preferredKind);
  const fetchLimit = Math.min(100, pageSize + 12);
  const rowsRes = await db
    .prepare(
      `WITH ordered AS MATERIALIZED (
        SELECT c."id", c."dk" ${fromSql} ${fullWhere} ${order.sql}
      ),
      numbered AS (
        SELECT "id", "dk", ROW_NUMBER() OVER () AS _ord FROM ordered
      ),
      deduped AS (
        SELECT "id", _ord, ROW_NUMBER() OVER (PARTITION BY "dk" ORDER BY _ord ASC) AS _rn FROM numbered
      ),
      paged AS (
        SELECT "id", _ord FROM deduped WHERE _rn = 1 ORDER BY _ord ASC LIMIT ? OFFSET ?
      )
      SELECT c."hitJson" FROM paged p JOIN "CatalogListing" c ON c."id" = p."id" ORDER BY p._ord ASC`,
    )
    .bind(...fullParams, ...order.params, fetchLimit, offset)
    .all<{ hitJson: string }>();

  const items = dedupeSearchHits(rowsRes.results.map((r) => JSON.parse(r.hitJson) as CatalogHit)).slice(0, pageSize);

  const out: CatalogListResponse = {
    total,
    uniqueListings,
    page,
    pageSize,
    pageCount,
    items,
    facets,
  };
  setCachedD1(cKey, out);
  return out;
}

export async function findListingD1(key: string): Promise<Listing | null> {
  const db = getD1();
  if (!db) return null;

  let decoded = key;
  try {
    decoded = decodeURIComponent(key).trim();
  } catch {
    decoded = key.trim();
  }
  const clean = decoded.replace(/^\//, "");
  const lower = clean.toLowerCase();

  const exact = await db
    .prepare(`SELECT "rowJson" FROM "CatalogListing" WHERE "linkKey" = ? OR "id" = ? LIMIT 1`)
    .bind(clean, clean)
    .first<{ rowJson: string }>();
  if (exact) return JSON.parse(exact.rowJson) as Listing;

  const bySlug = await db
    .prepare(`SELECT "rowJson" FROM "CatalogListing" WHERE lower("slug") = ? OR lower("name") = ? LIMIT 1`)
    .bind(lower, lower)
    .first<{ rowJson: string }>();
  if (bySlug) return JSON.parse(bySlug.rowJson) as Listing;

  if (lower.length >= 3) {
    const escapedLower = escapeLike(lower);
    const fuzzy = await db
      .prepare(`SELECT "rowJson" FROM "CatalogListing" WHERE lower("slug") = ? OR lower("slug") LIKE ? ESCAPE '\\' OR lower("slug") LIKE ? ESCAPE '\\' LIMIT 1`)
      .bind(`${lower}-mcp-server`, `%-${escapedLower}`, `${escapedLower}-%`)
      .first<{ rowJson: string }>();
    if (fuzzy) return JSON.parse(fuzzy.rowJson) as Listing;
  }

  return null;
}

export async function findTwinsD1(dk: string, excludeId: string): Promise<Listing[]> {
  const db = getD1();
  if (!db) return [];
  const res = await db
    .prepare(`SELECT "rowJson" FROM "CatalogListing" WHERE "dk" = ? AND "id" != ? LIMIT 10`)
    .bind(dk, excludeId)
    .all<{ rowJson: string }>();
  return res.results.map((r) => JSON.parse(r.rowJson) as Listing);
}

export async function findRelatedD1(goal: string, excludeId: string, limit = 6): Promise<Listing[]> {
  const db = getD1();
  if (!db) return [];
  const res = await db
    .prepare(`SELECT "rowJson" FROM "CatalogListing" WHERE "goal" = ? AND "id" != ? AND "installable" = 1 ORDER BY "rankScore" DESC LIMIT ?`)
    .bind(goal, excludeId, limit)
    .all<{ rowJson: string }>();
  return res.results.map((r) => JSON.parse(r.rowJson) as Listing);
}
