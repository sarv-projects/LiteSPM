#!/usr/bin/env node
/**
 * Hydrates real GitHub stargazerCount values into web/data/catalog.json
 * using GitHub's GraphQL API (60 repositories per query).
 *
 * Usage:
 *   GITHUB_TOKEN=$(gh auth token) node scripts/hydrate-github-stars.mjs
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const CATALOG_PATH = path.join(process.cwd(), "data", "catalog.json");
const CACHE_PATH = path.join(process.cwd(), "data", "github-stars-cache.json");
let TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
if (!TOKEN) {
  try {
    const out = execFileSync("git", ["credential", "fill"], {
      input: "protocol=https\nhost=github.com\n\n",
      encoding: "utf8",
    });
    for (const line of out.split(/\r?\n/)) {
      if (line.startsWith("password=")) {
        TOKEN = line.slice("password=".length).trim();
        break;
      }
    }
  } catch {
    TOKEN = "";
  }
}

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN or GH_TOKEN environment variable.");
  process.exit(1);
}

const GH_URL_RE = /github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)/i;
const VALID_PART_RE = /^[A-Za-z0-9_.-]{1,100}$/;

function extractRepo(item) {
  const candidates = [
    item.url,
    item.repoUrl,
    item.sourceUrl,
    item.publisher?.url,
    typeof item.source === "string" ? item.source : "",
  ];
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    const m = GH_URL_RE.exec(raw);
    if (m) {
      const owner = m[1];
      const repo = m[2].replace(/\.git$/i, "").replace(/[?#].*$/, "");
      if (
        VALID_PART_RE.test(owner) &&
        VALID_PART_RE.test(repo) &&
        !["topics", "orgs", "marketplace", "sponsors", "features", "apps", "settings"].includes(owner.toLowerCase())
      ) {
        return `${owner.toLowerCase()}/${repo.toLowerCase()}`;
      }
    }
  }
  // Fallback: scan stringified item if nested fields hold a github.com URL
  const blob = JSON.stringify(item);
  const m = GH_URL_RE.exec(blob);
  if (m) {
    const owner = m[1];
    const repo = m[2].replace(/\.git$/i, "").replace(/[?#].*$/, "");
    if (
      VALID_PART_RE.test(owner) &&
      VALID_PART_RE.test(repo) &&
      !["topics", "orgs", "marketplace", "sponsors", "features", "apps", "settings"].includes(owner.toLowerCase())
    ) {
      return `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    }
  }
  return null;
}

const items = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
const cache = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, "utf8")) : {};

const repoByIndex = new Array(items.length);
const uniqueRepos = new Set();

for (let i = 0; i < items.length; i++) {
  const key = extractRepo(items[i]);
  repoByIndex[i] = key;
  if (key) uniqueRepos.add(key);
}

const toFetch = [...uniqueRepos].filter((k) => !(k in cache));
console.log(`Catalog rows: ${items.length} | Unique GitHub repos: ${uniqueRepos.size} | Cached: ${uniqueRepos.size - toFetch.length} | To fetch: ${toFetch.length}`);

const BATCH_SIZE = 50;
const CONCURRENCY = 4;
const batches = [];
for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
  batches.push(toFetch.slice(i, i + BATCH_SIZE));
}

let completed = 0;
let rateLimitRemaining = 5000;

async function fetchBatch(batch, attempt = 1) {
  const fields = batch
    .map((slug, idx) => {
      const [owner, name] = slug.split("/");
      return `r${idx}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { stargazerCount }`;
    })
    .join("\n");

  const query = `query { rateLimit { remaining resetAt } ${fields} }`;

  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "litespm-catalog-hydrator/1.0",
    },
    body: JSON.stringify({ query }),
  });

  if ((res.status === 502 || res.status === 503 || res.status === 429 || res.status === 403) && attempt <= 4) {
    const waitMs = attempt * 2000;
    await new Promise((r) => setTimeout(r, waitMs));
    return fetchBatch(batch, attempt + 1);
  }

  if (!res.ok) {
    throw new Error(`GraphQL HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }

  const json = await res.json();
  if (json.data?.rateLimit?.remaining != null) {
    rateLimitRemaining = json.data.rateLimit.remaining;
  }
  const data = json.data || {};
  for (let idx = 0; idx < batch.length; idx++) {
    const node = data[`r${idx}`];
    cache[batch[idx]] = node && typeof node.stargazerCount === "number" ? node.stargazerCount : 0;
  }
}

let cursor = 0;
async function worker() {
  while (cursor < batches.length) {
    const myIdx = cursor++;
    const batch = batches[myIdx];
    try {
      await fetchBatch(batch);
    } catch (err) {
      console.error(`Batch ${myIdx} failed:`, err.message);
      for (const slug of batch) {
        if (!(slug in cache)) cache[slug] = 0;
      }
    }
    completed++;
    if (completed % 25 === 0 || completed === batches.length) {
      writeFileSync(CACHE_PATH, JSON.stringify(cache));
      console.log(`Progress: ${completed}/${batches.length} batches | rateLimitRemaining=${rateLimitRemaining}`);
    }
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, batches.length)) }, () => worker()));
writeFileSync(CACHE_PATH, JSON.stringify(cache));

let hydrated = 0;
let mcpHydrated = 0;
let skillHydrated = 0;
for (let i = 0; i < items.length; i++) {
  const key = repoByIndex[i];
  const stars = key ? Number(cache[key] || 0) : 0;
  if (stars > 0) {
    items[i].stars = stars;
    hydrated++;
    if (items[i].kind === "mcp") mcpHydrated++;
    if (items[i].kind === "skill") skillHydrated++;
  }
}

writeFileSync(CATALOG_PATH, JSON.stringify(items));

const topMcp = items
  .filter((x) => x.kind === "mcp" && Number(x.stars || 0) > 0)
  .sort((a, b) => (b.stars || 0) - (a.stars || 0))
  .slice(0, 8)
  .map((x) => `${x.name} (${x.stars})`);

console.log(`HYDRATION_DONE total=${items.length} hydrated=${hydrated} mcp=${mcpHydrated} skill=${skillHydrated}`);
console.log("TOP_MCP_BY_STARS:", topMcp.join(" | "));
