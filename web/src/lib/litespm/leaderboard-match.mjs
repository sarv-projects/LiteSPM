/**
 * Strict canonical identity join for external leaderboard rows (skills.sh,
 * GitHub Stars) against LiteSPM catalog rows.
 *
 * Security / integrity rule (WEB-01):
 * Never attach an external popularity metric, detail route, or install command
 * unless (kind, owner/repo, canonical name/slug/subpath) all match unambiguously.
 * Collisions or unqualified joins MUST yield `matched: false` with no install action.
 */

export function normalizeSlug(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Extract normalized `owner/repo` from a GitHub URL, skills.sh URL, or bare `owner/repo`.
 */
export function extractOwnerRepo(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare owner/repo
  if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
    return trimmed.replace(/\.git$/i, "").toLowerCase();
  }

  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const parts = url.pathname.split("/").filter(Boolean);
    if ((host === "github.com" || host === "skills.sh") && parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, "");
      if (owner && repo) return `${owner}/${repo}`.toLowerCase();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extract the trailing subpath segment (e.g. `find-skills` from
 * `https://github.com/vercel-labs/skills/tree/main/skills/find-skills`).
 */
export function extractSubpathLeaf(input) {
  if (!input || typeof input !== "string") return null;
  try {
    const url = new URL(input.trim());
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length >= 3) {
      return normalizeSlug(parts[parts.length - 1]);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Strictly match a skills.sh row `{ name, repo }` against catalog rows.
 * Returns `{ matched: true, item }` only when a single canonical skill row
 * matches kind="skill", exact owner/repo, and exact slug/name/subpath.
 * Any collision or missing publisher/repo match returns `{ matched: false, reason }`.
 */
export function matchSkillRow(skill, catalog) {
  const targetRepo = extractOwnerRepo(skill?.repo);
  const targetSlug = normalizeSlug(skill?.name);
  const targetName = String(skill?.name ?? "").trim().toLowerCase();
  if (!targetRepo || !targetSlug) {
    return { matched: false, reason: "missing_identity", item: null };
  }

  const candidates = [];
  for (const item of catalog) {
    if (!item || item.kind !== "skill") continue;
    const itemRepo =
      extractOwnerRepo(item.skillSource) ||
      extractOwnerRepo(item.repository) ||
      extractOwnerRepo(item.repoUrl) ||
      extractOwnerRepo(item.publisher?.url);

    if (itemRepo !== targetRepo) continue;

    const itemSlug = normalizeSlug(item.slug);
    const itemName = normalizeSlug(item.name);
    const subpathLeaf = extractSubpathLeaf(item.skillSource) || extractSubpathLeaf(item.publisher?.url);

    const nameMatches =
      itemSlug === targetSlug ||
      itemName === targetSlug ||
      String(item.name ?? "").trim().toLowerCase() === targetName ||
      subpathLeaf === targetSlug;

    if (!nameMatches) continue;
    candidates.push(item);
  }

  if (candidates.length === 0) {
    return { matched: false, reason: "no_exact_match", item: null };
  }

  // Deduplicate identical canonical IDs (raw catalog can contain exact duplicate rows).
  const byId = new Map();
  for (const c of candidates) {
    if (!byId.has(c.id)) byId.set(c.id, c);
  }
  const unique = [...byId.values()];

  // If multiple distinct canonical IDs exist for the same repo+slug, prefer a single
  // verified vendor-manifest row if unique; otherwise treat as an ambiguous collision.
  if (unique.length > 1) {
    const verified = unique.filter((c) => c.publisher?.verified === true);
    if (verified.length === 1) {
      return { matched: true, reason: "verified_exact_match", item: verified[0] };
    }
    return { matched: false, reason: "collision", item: null };
  }

  const winner = unique[0];
  if (winner.installability === "discovery_only") {
    return { matched: false, reason: "discovery_only", item: null };
  }

  return { matched: true, reason: "exact_match", item: winner };
}

/**
 * Strictly match an MCP leaderboard row `{ slug, name, repo }` against catalog rows.
 */
export function matchMcpRow(mcp, catalog) {
  const targetRepo = extractOwnerRepo(mcp?.repo);
  const targetSlug = normalizeSlug(mcp?.slug);
  const targetName = normalizeSlug(mcp?.name);
  if (!targetRepo || !targetSlug) {
    return { matched: false, reason: "missing_identity", item: null };
  }

  const candidates = [];
  for (const item of catalog) {
    if (!item || item.kind !== "mcp") continue;
    const itemRepo =
      extractOwnerRepo(item.repository) ||
      extractOwnerRepo(item.repoUrl) ||
      extractOwnerRepo(item.publisher?.url);

    const targetOwner = targetRepo.split("/")[0];
    const itemOwner = (item.publisher?.name || "").trim().toLowerCase();
    const repoMatches = itemRepo === targetRepo || (itemRepo === null && itemOwner === targetOwner && item.publisher?.verified === true);
    if (!repoMatches) continue;

    const itemSlug = normalizeSlug(item.slug);
    const itemIdLower = String(item.id ?? "").toLowerCase();
    const slugMatches =
      itemSlug === targetSlug ||
      normalizeSlug(item.name) === targetName ||
      itemIdLower.endsWith(`:${targetSlug}`) ||
      itemIdLower.endsWith(`-${targetSlug}`);

    if (!slugMatches) continue;
    candidates.push(item);
  }

  if (candidates.length === 0) {
    return { matched: false, reason: "no_exact_match", item: null };
  }

  const byId = new Map();
  for (const c of candidates) {
    if (!byId.has(c.id)) byId.set(c.id, c);
  }
  const unique = [...byId.values()];

  if (unique.length > 1) {
    // Prefer a single verified vendor-manifest entry over awesome-list duplicates of the same repo+slug.
    const verified = unique.filter((c) => c.publisher?.verified === true);
    if (verified.length === 1) {
      return { matched: true, reason: "verified_exact_match", item: verified[0] };
    }
    return { matched: false, reason: "collision", item: null };
  }

  const winner = unique[0];
  if (winner.installability === "discovery_only") {
    return { matched: false, reason: "discovery_only", item: null };
  }

  return { matched: true, reason: "exact_match", item: winner };
}
