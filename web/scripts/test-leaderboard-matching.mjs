#!/usr/bin/env node
/**
 * test-leaderboard-matching.mjs (WEB-01 acceptance test)
 *
 * Verifies exact-publisher canonical matching for Vercel, GitHub, and Anthropic
 * fixtures and guarantees that cross-publisher collisions or unqualified joins
 * yield matched: false with zero install action.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { matchMcpRow, matchSkillRow } from "../src/lib/litespm/leaderboard-match.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const catalog = JSON.parse(readFileSync(path.join(root, "data", "catalog.json"), "utf8"));
const leaderboard = JSON.parse(
  readFileSync(path.join(root, "src", "lib", "litespm", "trending-leaderboard.json"), "utf8"),
);

// 1. Live catalog fixture: Vercel Labs find-skills MUST match skill:vercel-labs:find-skills, NEVER aliyun.
const vercelRes = matchSkillRow({ name: "find-skills", repo: "vercel-labs/skills" }, catalog);
assert.equal(vercelRes.matched, true, "vercel-labs/skills find-skills should match canonical catalog row");
assert.equal(vercelRes.item.id, "skill:vercel-labs:find-skills");
assert.notEqual(vercelRes.item.id, "skill:aliyun:alibabacloud-find-skills");

// 2. Live catalog fixture: GitHub MCP Server MUST match github/github-mcp-server canonical row.
const githubRes = matchMcpRow(
  { slug: "github-mcp-server", name: "GitHub MCP Server", repo: "github/github-mcp-server" },
  catalog,
);
assert.equal(githubRes.matched, true, "github/github-mcp-server should match canonical catalog row");
assert.equal(githubRes.item.id, "mcp:builtin:mcp-registry:io.github.github-github-mcp-server");

// 3. Live catalog fixture: Anthropic PDF skill MUST match skill:anthropics:pdf, never another publisher.
const anthropicRes = matchSkillRow({ name: "pdf", repo: "anthropics/skills" }, catalog);
assert.equal(anthropicRes.matched, true, "anthropics/skills pdf should match canonical catalog row");
assert.equal(anthropicRes.item.id, "skill:anthropics:pdf");

// 4. Collision / impostor fixture: only Alibaba row present when querying vercel-labs/skills -> MUST NOT match.
const impostorCatalog = [
  {
    id: "skill:aliyun:alibabacloud-find-skills",
    name: "Alibabacloud Find Skills",
    slug: "alibabacloud-find-skills",
    kind: "skill",
    installability: "metadata_verified",
    skillSource: "https://github.com/aliyun/alibabacloud-aiops-skills/tree/master/skills/alibabacloud-find-skills",
    publisher: { name: "aliyun", verified: false },
  },
];
const impostorRes = matchSkillRow({ name: "find-skills", repo: "vercel-labs/skills" }, impostorCatalog);
assert.equal(impostorRes.matched, false, "Cross-publisher impostor MUST NOT match");
assert.equal(impostorRes.item, null);

// 5. Ambiguous collision fixture: two unverified distinct IDs for same repo+slug -> MUST NOT match.
const ambiguousCatalog = [
  {
    id: "skill:vercel-labs:find-skills-a",
    name: "find-skills",
    slug: "find-skills",
    kind: "skill",
    installability: "metadata_verified",
    skillSource: "https://github.com/vercel-labs/skills/tree/main/skills/find-skills",
    publisher: { name: "vercel-labs", verified: false },
  },
  {
    id: "skill:vercel-labs:find-skills-b",
    name: "find-skills",
    slug: "find-skills",
    kind: "skill",
    installability: "metadata_verified",
    skillSource: "https://github.com/vercel-labs/skills/tree/main/skills/find-skills",
    publisher: { name: "vercel-labs", verified: false },
  },
];
const collisionRes = matchSkillRow({ name: "find-skills", repo: "vercel-labs/skills" }, ambiguousCatalog);
assert.equal(collisionRes.matched, false, "Ambiguous duplicate IDs MUST yield no install action");
assert.equal(collisionRes.reason, "collision");

// 6. Generated trending-leaderboard.json invariant: zero unmatched rows may carry linkKey/installCommand,
// and find-skills MUST point to vercel-labs, never aliyun.
for (const row of [...leaderboard.topSkills, ...leaderboard.topMcp]) {
  if (!row.matched) {
    assert.equal(row.linkKey, null, `Unmatched row ${row.name} must not have linkKey`);
    assert.equal(row.installId, null, `Unmatched row ${row.name} must not have installId`);
    assert.equal(row.installCommand, null, `Unmatched row ${row.name} must not have installCommand`);
  }
}
const findSkillsRow = leaderboard.topSkills.find((s) => s.name === "find-skills");
if (findSkillsRow) {
  assert.equal(findSkillsRow.repo, "vercel-labs/skills");
  assert.equal(findSkillsRow.installId, "skill:vercel-labs:find-skills");
}

console.log("OK leaderboard-matching: Vercel, GitHub, Anthropic exact-publisher & collision tests passed.");
