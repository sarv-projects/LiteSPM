# Catalog Builder, Release Architecture & Search

> **Snapshot basis:** reconciled against commit `dc02df0f` (2026-12-14). The committed pointer is
> `rel-2026-12-14-01` (sequence 156, 68,998 items); the canonical origin serves
> `rel-2026-12-10-01` (sequence 155) and the legacy Worker serves `rel-2026-10-21-01`
> (sequence 151, 69,376 items).

> **Honesty note (updated 2026-10-15).** Sections 1 and 2 describe a target output shape that the
> builder only partially produces; the live origin serves the emitted tree (pointer, manifest,
> listings and versions — sharded when a kind exceeds 20 MiB, §2.1).
>
> *   `CompileRelease` emits `v1/current.json` and
>     `v1/releases/<id>/{listings,versions,manifest}.json`
>     (`internal/catalogbuild/compiler.go`), splitting a listings or versions kind across
>     `-NNNN` shards when it exceeds 20 MiB (§2.1). It does **not** emit `index.json`,
>     `shards/<kind>/<category>.json`, `items/`, or `metadata.json` as drawn in §1 and §2.
> *   The publisher has landed as `litespm catalog build` (`cmd/litespm/main.go`), which cuts the
>     release from the dataset, owns the pointer, and — via `-materialize`, invoked by
>     `scripts/deploy-pages.sh` — reproduces a released tree byte for byte.
>     `test/catalog_e2e_test.go` syncs it end to end (build → serve → sync → search → offline
>     reload). **The live origin was re-published on 2026-10-05**: it serves the Go-built pointer
>     (`rel-2026-10-05-01`, sequence 143, `schemaVersion` 1) and the release tree it digests, and
>     `catalog sync` against it was verified from a clean data root (5,814 indexed at the time;
>     the release it named has since been replaced — see the pointer note below).
> *   The `_headers` cache policy in §4 **is** implemented — `scripts/deploy-pages.sh` writes it
>     into the staging directory at deploy time. It is a build artifact under the gitignored
>     `pages-dist/`, so it is absent from the source tree. §4's signature stanza
>     (`/v1/current.json.sigstore.json`) matches what `deploy-pages.sh` now publishes: when the
>     deploy runs with a signing identity (CI's OIDC token), the pointer is signed with
>     `cosign sign-blob --bundle`, and `catalog sync` verifies that bundle before consuming the
>     pointer (`internal/catalog`, `LITESPM_REQUIRE_CATALOG_SIGNATURE=1` to refuse unsigned
>     origins). A local deploy without an identity skips signing and says so.
> *   Ownership: `scripts/build_full_catalog.py` now produces only the dataset
>     (`web/data/catalog.json`) and the stats in `web/data/release.json`; the served pointer and
>     release tree have a single writer, `litespm catalog build`. That split (Python = ingestion,
>     Go = publication) is what the code does, and it is the ratified resolution of locked decision
>     D4 — **amended, not reversed**, on 2026-10-19
>     ([ARCH/07 D-022](07-DECISIONS.md#d-022-canonical-catalog-builder-is-the-go-catalogbuild-d4--contested-open)).
> *   The committed `web/public/v1/current.json` is Go-built (`schemaVersion`, digest over
>     `manifest.json`, second-precision timestamps) and names **`rel-2026-12-14-01`**, sequence 156,
>     **68,998 items** (probe 2026-12-14). Earlier pointers this file used to name
>     (`rel-2026-10-17-01`, `rel-2026-10-07-01`, `rel-2026-10-05-01`) have since been **replaced at
>     the origin** and now return 404, so a probe is evidence only for the release it names.
>
> The normative path contract in §2 (`/v1/releases/...`) **is** what the client requests, and
> `TestReleasePathContractPinsDocumentedLayout` in `internal/catalog/catalog_test.go` pins it against
a server that serves only the documented tree. See
[31 — Competitive Landscape & Roadmap](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md) §4.2–§4.4.
The four-file tree + pointer are **live**: the origin serves them and `catalog sync` succeeds
against them (`SHIPPED`, [STATUS.md](../STATUS.md) §2). Only §1/§2's extra artifacts (`index.json`,
`shards/`, `items/`, `metadata.json`) remain `DESIGNED` — `CompileRelease` does not emit them.

## 1. Deterministic CI Catalog Builder

The catalog builder (`internal/catalogbuild`) compiles raw source snapshots into public static distribution assets. The build process is deterministic: given the same input snapshots and build version, the compiler produces byte-for-byte identical output.

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        Catalog Build Pipeline                          │
│                                                                        │
│   Ingest Source Snapshots (MCP Registry, Agent Skills, Marketplaces)   │
│         │                                                              │
│         ▼                                                              │
│   Deduplicate Listings (Identify Exact Digest Collisions)              │
│         │                                                              │
│         ▼                                                              │
│   Validate Domain Schemas (Draft 2020-12 Strict JSON Schema)           │
│         │                                                              │
│         ▼                                                              │
│   Partition Shards (shards/<kind>/<category>.json)          [DESIGNED] │
│         │                                                              │
│         ▼                                                              │
│   Generate Compact Search Index (index.json)                [DESIGNED] │
│         │                                                              │
│         ▼                                                              │
│   Calculate Manifest SHA-256 Digests (manifest.json)                   │
│         │                                                              │
│         ▼                                                              │
│   Generate Pointer & Release Metadata (/v1/current.json)               │
└────────────────────────────────────────────────────────────────────────┘
```

**`DESIGNED` stages are not emitted.** The compiled `CompileRelease` emits `v1/current.json` plus the
release tree: `manifest.json` and the listings/versions files, **split across shards when the content
needs it** (see §2.1). The shard/index/items/metadata stages above and the tree in §2 are the target
shape, pending the release publisher tracked in [31 §12](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md).

### 2.1 Sharding is a transport split, not that shard design

A release whose listings or versions exceed `catalogbuild.ReleaseShardMaxBytes` (20 MiB) is emitted as
several files — `listings-0000.json`, `listings-0001.json`, … — each a complete canonical array, each
recorded in the manifest exactly like any other file. This exists for one reason: **Cloudflare Workers
rejects any static asset over 25 MiB at upload time** (`wrangler deploy --dry-run` fails the whole
deploy with *Asset too large*), and the 69,376-row release of 2026-10-11 produced a 62 MiB
`listings.json`. It is deliberately NOT the logical shard format designed in §2 — no row is split, no
query is answered from a subset, and a client always fetches every shard of a kind.

Properties a reader may rely on:

- A release that fits in one shard keeps the historical `<base>.json` name and bytes, so a small release
  is byte-for-byte what it was and its digest does not move.
- Shard indices are zero-padded to four digits, so sorting shard names orders them numerically.
- `manifest.contentDigest` is still the digest of the release's **content**: the ordered concatenation
  of the shard files. Every byte is therefore covered twice — once by its own shard's digest and once
  by the content digest.
- The client (`internal/catalog`) reads old and new releases through one path: it gathers a kind's
  shards from the manifest, verifies each against its recorded digest, and decodes them in order. The
  cache persists the shards verbatim, so a cached release mirrors the origin file for file.

**The rest of the Free-plan budget, measured rather than remembered.** 25 MiB per asset is
the limit that forced §2.1 above, but it is not the only one, and nothing used to assert the
others — a change that spent the budget would fail at `wrangler deploy` and report a CDN
problem rather than an exhausted budget. `scripts/check_pages_limits.py` now measures a built
bundle against Cloudflare's published limits and `scripts/audit-pages-dist.sh` runs it on the
real one before upload:

| Free-plan limit | Value | This bundle (2026-10-15) |
| --- | --- | --- |
| Files per site | 20,000 | **1,553** — 7.8% of the budget (the site export `web/out`; the packaged bundle adds the release tree's few files) |
| Single asset | 25 MiB | **20.00 MiB** (`data/catalog-0001.json`; the release shards are capped at 20 MiB too) — 80% |
| Build timeout | 20 minutes | ~2 minutes locally |

The per-asset cap is the tightest at 80%, and `ReleaseShardMaxBytes` is 20 MiB precisely to
leave that headroom — raising it means re-checking Cloudflare's limit first. File count has
92% of its budget free, but it is no longer the number it was before the search shards: the
site now emits 1,021 search shards plus 318 product/category buckets, so a future change that
adds per-row files has less room than the 2026-10-13 figure suggested.

That table also rules out a tempting design: one static page per catalog entry. 68,998 pages
would fit the *paid* file count (100,000, with `PAGES_WRANGLER_MAJOR_VERSION=4`) but not the
20-minute build timeout, so per-slug server rendering — not 68,998 prerendered files — is the
only shape that would work there.

Source: <https://developers.cloudflare.com/pages/platform/limits/> (last updated 2026-09-05).

---

## 2. Public Distribution File Structure

The generated output directory (`dist/`) published to Cloudflare Pages follows an immutable release
hierarchy (**target shape — see the honesty note at the top of this document; `index.json`,
`shards/`, `items/` and `metadata.json` are not emitted today, and only the
`v1/releases/<id>/{manifest,listings,versions}.json` subset is part of the client contract**):

```text
dist/
  ├── index.html                                        # Marketplace Web UI
  ├── v1/
  │   ├── current.json                                  # Active release pointer
  │   └── releases/
  │       └── rel_01J9X8K2M4N5P6Q7R8S9T0U1V2/
  │           ├── metadata.json                         # release info & provenance [DESIGNED]
  │           ├── manifest.json                         # digest of every release file (emitted)
  │           ├── listings-0000.json                    # emitted; sharded above 20 MiB (§2.1)
  │           ├── listings-0001.json                    # emitted; one shard more when needed
  │           ├── versions-0000.json                    # emitted; sharded above 20 MiB (§2.1)
  │           ├── index.json                            # compact search index        [DESIGNED]
  │           ├── shards/                               #                             [DESIGNED]
  │           │   ├── mcp/
  │           │   │   ├── database.json
  │           │   │   └── developer-tools.json
  │           │   └── skill/
  │           │       └── git.json
  │           └── items/                                #                             [DESIGNED]
  │               ├── mcp%3Abuiltin%3Apostgres.json
  │               └── skill%3Abuiltin%3Areview-pr.json
```

### 2.1 Manifest Verification (`manifest.json`)
The manifest ensures that clients download authentic, uncorrupted files:
```json
{
  "$schema": "https://litespm.dev/schemas/v1/release-manifest.schema.json",
  "releaseId": "rel_01J9X8K2M4N5P6Q7R8S9T0U1V2",
  "files": {
    "index.json": {
      "size": 48210,
      "digest": "sha256:7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069"
    },
    "shards/mcp/database.json": {
      "size": 18230,
      "digest": "sha256:4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b"
    }
  }
}
```

---

## 3. Client Search Index & Deterministic Ranking

The local search index is `internal/catalog/search.go`. Downloading a compact `index.json` shard and filtering it in the browser is the `DESIGNED` client path (see §1/§2); the weights below are the **real, compiled scoring weights** and any future client index MUST reuse them so local and client ranking agree.

### 3.1 Deterministic Lexical Scoring Algorithm

`scoreListing` (unexported in `internal/catalog/search.go`) computes an additive score; there is no early-return tier that caps the score. The real weights are:

```go
func scoreListing(l *domain.Listing, queryNorm string, queryTokens []string) (float64, []string) {
    var score float64
    var matchedFields []string
    nameLower  := strings.ToLower(l.Name)
    titleLower := strings.ToLower(l.Title)
    summaryLower := strings.ToLower(l.Summary)
    idLower    := strings.ToLower(l.ID)

    // Exact canonical-ID match
    if idLower == queryNorm {
        score += 100.0
    }
    // Exact name, else prefix
    if nameLower == queryNorm {
        score += 50.0
    } else if strings.HasPrefix(nameLower, queryNorm) {
        score += 25.0
    }
    // Per query token, substring matches accumulate:
    for _, token := range queryTokens {
        if strings.Contains(nameLower, token)    { score += 10.0 }
        if titleLower != "" && strings.Contains(titleLower, token) { score += 8.0 }
        if summaryLower != "" && strings.Contains(summaryLower, token) { score += 4.0 }
        for _, cat := range l.Categories { // first matching category only
            if strings.Contains(strings.ToLower(cat), token) { score += 6.0; break }
        }
        for _, kw := range l.Keywords {    // first matching keyword only
            if strings.Contains(strings.ToLower(kw), token) { score += 5.0; break }
        }
    }
    // Dormant verification bonus (only when score > 0): security_audited +10, signature_verified +5.
    return score, matchedFields
}
```

Summary of real weights: exact ID `+100`; exact name `+50`; name prefix `+25`; per token — name `+10`, title `+8`, summary `+4`, category `+6`, keyword `+5`. Results sort by score descending, then name ascending; the default limit is 20.

*   **Measured stars, no usage signal:** the catalog carries a measured GitHub star count on 29,073 of 68,998 rows (hydrated by `web/scripts/hydrate-github-stars.mjs`) and no download or install counts. The web exposes `sort=stars` and its rank score includes a measured-star component; no popularity term multiplies the lexical relevance score above. A null star count never counts as zero or an estimate (ARCH/26 §12.4).

> Implementation note (honesty gap): `internal/catalog/search.go` also adds a verification bonus (`security_audited` +10, `signature_verified` +5) when `score > 0`. No adapter currently emits those levels (all emit `unverified`, and the catalog carries no audit evidence), so the bonus is dormant. Do not populate those levels — or rely on the bonus — until a real signature/audit check produces evidence (ARCH/26 §12.4). Do not introduce a second scoring table for the client index.

---

## 4. Cache Control & CDN Policies

Cloudflare Pages HTTP response headers are strictly configured via `_headers`, which
`scripts/deploy-pages.sh:31-42` generates into the staging directory at deploy time (a build
artifact under the gitignored `pages-dist/`, not a committed source file):

```text
# Immutable release directory (forever cached)
/v1/releases/*
  Cache-Control: public, max-age=31536000, immutable
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff

# Pointer file (always revalidate)
/v1/current.json
  Cache-Control: public, no-cache, must-revalidate
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff

# Signature bundle for the pointer (revalidate with it; never immutable)
/v1/current.json.sigstore.json
  Cache-Control: public, no-cache, must-revalidate
  Access-Control-Allow-Origin: *
  X-Content-Type-Options: nosniff
```

---

## 5. Public Dist Allowlist (CI Leak Protection)

The GitHub Actions release workflow publishes strictly from a staging allowlist directory:
1.  Copies only `*.json`, `*.html`, `*.css`, `*.js`, `*.svg` from `dist/`.
2.  Explicitly verifies that no Git directories (`.git/`), environment files (`.env`), private source configs, or test fixtures are included in the upload bundle.
