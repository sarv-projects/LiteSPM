# `scripts/` — repository scripts

The scripts in this directory are checked by `.github/workflows/ci.yml` where noted. `.github/workflows/ci.yml` syntax-checks the shell and
Python scripts, executes every `scripts/test_*.py` suite, runs the `gen_hosts_ts.go` regeneration
gate, packages and leak-audits the web bundle, and runs the npm wrapper tests. The release workflow
builds the cross-platform binaries with `build-release.sh`. The remaining research and maintenance
scripts are manual — including **`check_ci_local.sh`**, which mirrors the CI stages on your machine.

Capability states for the subsystems these scripts feed are in [STATUS.md](../STATUS.md); defect
history is in [REMEDIATION-PLAN.md](../REMEDIATION-PLAN.md).

## At a glance

| Script | Kind | Who runs it | Fails on bad input? |
|---|---|---|---|
| `build-release.sh` | bash | **Release** (`.github/workflows/release.yml`, on `v*` tags) | Yes — `set -euo pipefail`, `go build` aborts |
| `deploy-pages.sh` | bash | **Manual** (catalog origin packaging before `wrangler deploy`) | Yes — `set -euo pipefail` + explicit leak audit `exit 1` |
| `sandbox-all-agents.ps1` / `.sh` | PowerShell / bash | **Manual** — all 52 host adapters plus the real `litespm setup --all` path and bridge skill visibility | Yes — any failing Go test aborts |
| `check_ci_local.sh` | bash | **Manual** — mirrors `ci.yml` stage-for-stage (`--web`, `--quick` flags) | Yes — `set -euo pipefail`, every stage names itself on failure |
| `build_full_catalog.py` | Python | **Manual** (catalog dataset producer) | **No content assertions** — aborts if a fetch raises or a recorded snapshot fails verification (digest mismatch is refused); row/schema validation is fail-closed at release build time in Go |
| `snapshot_store.py` | Python | **Manual** (`python3 scripts/snapshot_store.py` runs its own self-test); imported by `build_full_catalog.py` | Yes — refuses tampered/malformed snapshots, http URLs, and fabricated entries (exit 1 on self-test failure) |
| `gen_hosts_ts.go` | Go (`//go:build ignore`) | **CI** (regeneration gate in `static-checks`) and **manual** (before committing host-adapter edits) | Yes — `os.Exit(1)` on write failure |
| `check_ci.py` | Python | **Manual** (status probe) | Yes by contract — exit `0` / `1` / `2` |
| `check_headers.py` | Python | **Manual** (upstream research) | No — prints, never asserts |
| `check_voltagent.py` | Python | **Manual** (upstream research) | No — prints, never asserts (network errors raise) |
| `fetch_test.py` | Python | **Manual** (upstream research) | No — catches every error and prints `ERR`, exits 0 |
| `parse_catalogs.py` | Python | **Manual** (upstream research) | No — prints, never asserts |
| `parse_skills.py` | Python | **Manual** (upstream research) | No — prints, never asserts |
| `sample_voltagent.py` | Python | **Manual** (upstream research) | No — prints, never asserts |
| `audit-pages-dist.sh` | bash | **Manual** — called by `deploy-pages.sh` | Yes — `set -euo pipefail` + explicit leak/digest `exit 1`; usage error exits 2. Also runs `check_pages_limits.py` on the bundle |
| `check_catalog_coherence.py` | Python | **CI** (`ci.yml`, `build-web` job, before the build) and **manual** | Yes — exit 1 naming every disagreement (row count / per-kind counts across `catalog.json`, `release.json` and the pointer), including any `installHint` that names another tool's installer or is not a `litespm …`/host-plugin command; exit 2 on a bad `--root` |
| `check_pages_limits.py` | Python | **CI** — called by `audit-pages-dist.sh` (so it runs in the `build-web` job each push/PR) and **manual** | Yes — exit 1 on a files/asset-size limit breach *or* when a limit is within `--headroom` (default 0.90) of being spent, exit 2 on a bad directory or a headroom outside `(0, 1]`. Prints the budget spent as well as the verdict. `--headroom 1.0` restores over-the-line-only |
| `migrate_dataset_transport.py` | Python | **Manual** — one-time historical migration (its header warns against re-running) | Yes, but it is historical: see the header before running it |
| `test_snapshot_lifecycle.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — exits non-zero on a failed check |
| `test_catalog_ingestion_safety.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — exits non-zero on a failed check |
| `test_remote_endpoints.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — exits non-zero on a failed check |
| `test_mcpmarket_source.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — exits non-zero on a failed check |
| `test_skill_promotion.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — exits non-zero on a failed check |
| `test_builder_parity.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes — compares dataset rows with the materialized Go release and fails on undeclared differences |
| `test_pages_limits.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes - 22 checks over the Pages budget gate: over-limit, within-headroom, `--headroom 1.0`, bad thresholds, missing directory |
| `test_resolve_directory_mcp_launches.py` | Python (test) | **CI** (`for suite in scripts/test_*.py`) and manual | Yes - pins exact owner+repository promotion, remote/stdio copying, and refusal on a different owner/repository, a missing version or an already-installable row |
| `resolve_directory_mcp_launches.py` | Python | **Manual**, called by `build_full_catalog.py` on a full run | Yes - promotes a directory row only when its publisher login + repository slug exactly equal a launch-bearing MCP Registry row's GitHub owner + repository; records `resolvedFrom`, is idempotent, and never rewrites an installable row |

`scripts/__pycache__/` is a build artifact of `python3 -m py_compile` and is gitignored — it is not
a script.

The eight `scripts/test_*.py` suites (`test_snapshot_lifecycle.py`,
`test_catalog_ingestion_safety.py`, `test_remote_endpoints.py`, `test_mcpmarket_source.py`,
`test_skill_promotion.py`, `test_builder_parity.py`, `test_pages_limits.py`,
`test_resolve_directory_mcp_launches.py`) run in CI.
`snapshot_store.py`'s own self-test remains manual. The CI test loop is offline: fixtures replace
network responses, so producer safety checks do not depend on upstream availability.

---

## `build-release.sh` — cross-platform release binaries

- **Purpose.** Compile the CLI for six targets and write a checksum file.
- **Invocation.** `VERSION=0.6.0 ./scripts/build-release.sh` (from the repo root; `VERSION` is
  required, and the release workflow passes the tag's version then asserts it equals
  `npm/package.json`).
- **Inputs.** `./cmd/litespm` source, the Go toolchain.
- **Outputs.** `dist/litespm-windows-{amd64,arm64}.exe`, `dist/litespm-linux-{amd64,arm64}`,
  `dist/litespm-darwin-{amd64,arm64}`, `dist/SHA256SUMS.txt` (from `sha256sum` or `shasum -a 256`),
  built with `-trimpath -ldflags "-s -w -X main.Version=…"`, `CGO_ENABLED=0`.
- **Who runs it.** The release workflow only (`Compile Release Binaries`, with `VERSION` derived
  from the tag). CI never executes it — only `bash -n` syntax-checks it, so a broken target surfaces
  at tag time, not on a pull request.
- **Truthfulness gaps.** `SHA256SUMS.txt` generated here is a hash-only record: the release's
  authenticity comes from the sibling Sigstore bundles the release workflow writes beside each
  artifact (`cosign sign-blob --bundle`, see [SECURITY.md](../SECURITY.md)); the npm installer
  checks both the hash and signature. The script fails with an actionable error if neither
  `sha256sum` nor `shasum` exists.

## `deploy-pages.sh` — Cloudflare Pages packaging + leak audit

- **Purpose.** Materialize the released catalog `/v1` tree into a `pages-dist/` directory, write the
  `_headers` CDN cache policy (`ARCH/18` §4), and audit the staged tree for source/secret leaks
  (`ARCH/18` §5 strict allowlist). The website itself is a Next.js standalone app deployed on Vercel;
  this script no longer builds or copies a static Next export.
- **Invocation.** `./scripts/deploy-pages.sh` from the repo root.
- **Inputs.** The released pointer `web/public/v1/current.json` (must exist — it is the release the
  bundle reproduces).
- **Outputs.** `pages-dist/` = `go run ./cmd/litespm catalog build --materialize --out pages-dist`,
  which reproduces the released pointer's id/sequence/createdAt and manifest **byte for byte**
  (release ids are immutable in the CDN cache, so the deployed bytes must be exactly the bytes the
  pointer digests; the command fails closed if the pointer is missing or not a Go-built pointer) +
  `_headers` (immutable `/v1/releases/*`, no-cache `/v1/current.json`, CORS, `nosniff`).
  `pages-dist/` is gitignored.
- **Who runs it.** Maintainers run it by hand before `wrangler deploy`; CI no longer calls it because
  the website build is a standalone Next app. The `wrangler.toml` (`name = "litespm"`,
  `[assets] directory = "./pages-dist"`) upload is a separate step. The Worker serves `/v1/*` from the
  asset binding and redirects every other path to `WEB_ORIGIN` (the Vercel app).
- **Truthfulness gaps.** It packages, it does not deploy. It reproduces the released pointer but
  never cuts a new release: refreshing the catalog is `python3 scripts/build_full_catalog.py`
  (dataset) then `go run ./cmd/litespm catalog build --out web/public` (pointer + tree), and only
  then this script. `web/` is installed with a strict **`npm ci`** (no `npm install` fallback), so a
  lockfile mismatch fails the packaging run instead of being hidden. Its
  forbidden-file `find` expression rejects `.go`, `.env*`, `.pem`, `.key`, `.db`, `.sqlite*` and any
  `.ts` file, but cannot catch a secret pasted into `.json`/`.html`. Because CI runs the script,
  the audit **is** enforced on every push/PR.

## `build_full_catalog.py` — **the catalog dataset producer**

- **Purpose.** Fetch upstream markdown registries, normalize them into catalog rows, and publish
  the dataset the site and `litespm catalog build` consume (`STATUS.md` §2, `ARCH/31` §4.3).
- **Invocation.** `python3 scripts/build_full_catalog.py` from the repo root (Python 3, stdlib only).
  Default run **replays recorded snapshots** (network only for entries never fetched) and is
  byte-reproducible; `--refresh` re-fetches with conditional requests (`If-None-Match`) and replaces
  a recording only when the server reports a change (`304` or an identical content digest keeps
  it). `--check` is the offline syntax/provenance gate; `--output` overrides the output directory.
- **Snapshot layer.** Every fetch is recorded first (raw bytes + ETag + `sha256:` digest + fetch
  timestamp) by `snapshot_store.py` under `source-snapshots/<slug>-<sha256(url)[:12]>/`
  (gitignored; override with `LITESPM_SOURCE_SNAPSHOT_DIR`), in the `SourceSnapshot` record shape
  of `ARCH/03` §4. The parse always reads the recorded bytes; a recording whose digest does not
  match its bytes is refused (fatal), a fetch that failed records nothing (it goes to
  `failures.jsonl`), and a refresh that cannot reach upstream keeps the recording while printing
  an explicit `STALE` notice.
- **Inputs.** Recorded snapshots of upstream raw GitHub markdown (`punkpeye/awesome-mcp-servers`,
  `VoltAgent/awesome-agent-skills`, `modelcontextprotocol/servers`), vendor plugin marketplace
  manifests, and the two registries `web/data/hosts.json` + `web/data/skill-targets.json` (run
  `gen_hosts_ts.go` first — if they are unreadable the script warns and publishes **empty** host
  lists).
- **Outputs.** `web/data/catalog.json` (**68,998 rows** as committed; every listing id passes through
  fail-closed `canonical_id()`, which strips query junk/apostrophes and maps everything outside
  `[A-Za-z0-9_.~%+-]` to `-` — an earlier revision shipped six ids the domain grammar rejects) and
  the dataset stats in `web/data/release.json` (`itemCount`, per-kind counts, `hostCompatibility`,
  `datasetDigest`; the `releaseId`/`sequence`/`manifestDigest`/`createdAt` keys belong to
  `litespm catalog build` and are preserved on merge). **It no longer writes
  `web/public/v1/current.json`** — the served pointer and release tree have a single owner, the Go
  builder.
- **Completeness contract.** Every run ends by printing a machine-readable
  `CATALOG_INGESTION_STATUS {...}` line. `completeness` is `complete` when every source ran and none
  is incomplete, `partial` when the run was scoped (`--only-source` / `--skip-source`), and
  `incomplete` when a source could not be taken in full. The producer reports this verdict, but the
  current release builder does not enforce it as a release gate. An upstream-listed location that
  **our own** crawl policy refuses (skills.sh's sub-sitemaps list
  `robots.txt`-disallowed `/api/git/…` paths) is counted in `refusedLocs` and shown on that source's
  summary line, and deliberately does **not** make the source incomplete: the refusal is our choice,
  not a hole in the upstream. A location refused for any other reason — a foreign host, a cleartext URL,
  a path the feed does not define — still marks the source incomplete, because that is an upstream
  defect and silence would be a lie.
- **Who runs it.** Manual, by a maintainer, whenever the catalog should be refreshed. **CI never
  runs it** — so a green build says nothing about catalog freshness or correctness.
- **Truthfulness gaps.** It shares the publication pipeline with `litespm catalog build`: Python
  owns ingestion (dataset rows), Go owns publication (pointer, release id/sequence, digests). This
  split is the ratified D4 decision (2026-10-19; `STATUS.md` §2 and `ARCH/07 D-022`). It has **no
  content assertions** — no row-count floor, no schema/ID validation of its own (the fail-closed validation
  lives in `catalogbuild.ParseDataset` and runs at release build time), no non-zero exit when output
  is degraded; vendor-source fetch failures are printed as `skipped` and the build continues. By
  documented policy it publishes `stars: null` on every row (no popularity figures are invented).
  A separate measured hydration step (`web/scripts/hydrate-github-stars.mjs`) may fill a real
  GitHub count afterwards; the committed 2026-12-14 dataset carries one on 29,073 rows.

## `gen_hosts_ts.go` — host registries for the web data files

- **Purpose.** Generate the site's host data *from the Go source* so the public site cannot drift
  from the shipped binary.
- **Invocation.** `go run scripts/gen_hosts_ts.go` from the repo root (build tag `ignore`, so it is
  excluded from `go build ./...`).
- **Inputs.** `host.ListAdapters()` (bridge adapters) and `skills.AgentTargets()` (skill install
  targets). It fakes `HOME` to `/tmp/__litespm_home__` so no maintainer path leaks into the output.
- **Outputs.** `web/data/hosts.json` (**52** bridge hosts, matching `litespm host list` as of 2026-11-10) and `web/data/skill-targets.json`
  (**81** as committed; the generator emits 81 from `skills.AgentTargets()`, and the committed file
  was regenerated on 2026-10-15 — the CI regeneration gate passes). Since 2026-10-22 each remote
  host also carries `remoteTransports`, the `RemoteEntrySpec.Transports` set the binary writes
  against (sorted, so two runs are byte-identical). Before that the site kept its own hand-written
  copy of the same fact, which stayed at eight rows when the registry grew to forty-six and left
  the site reporting the transport as unknown for 38 hosts — `web/src/lib/litespm/availability.ts` reads
  the emitted field now.
- **Who runs it.** Manual, whenever an adapter or skill target is added/renamed, and **before**
  `build_full_catalog.py`.
- **Truthfulness gaps.** The committed JSON can only lag the registry if someone changes the
  registry without re-running the generator — but the CI `static-checks` job **does** run it and
  fails on a diff, so the gate is automated. Windows user paths are deliberately not synthesised (registry policy,
  `ARCH/30`) — `userPath` is the Unix resolution with `~` substitution, or `<project>`.

## `check_ci.py` — latest CI run status

- **Purpose.** Report whether the most recent `ci.yml` run (and its jobs) passed.
- **Invocation.** `python3 scripts/check_ci.py`; set `GITHUB_TOKEN` to avoid anonymous rate limits
  and to fetch failed-job logs.
- **Inputs.** GitHub REST API for `sarv-projects/LiteSPM` (`/actions/workflows/ci.yml/runs`, scoped
  so a Release run can never mask a red CI run).
- **Outputs.** stdout report; exit **0** = latest run succeeded, **1** = failed/errored,
  **2** = could not determine (network/API/parse, or no verdict yet).
- **Who runs it.** Manual. No workflow invokes it (CI only byte-compiles it).
- **Truthfulness gaps.** The repository path is hard-coded, so a fork or renamed remote needs an
  edit. It reports a run's status; it is not itself a gate for anything.

## Upstream research scripts (never wired, never asserting)

These six were written while identifying catalog sources. They fetch public markdown and **print**
counts/samples; none of them validates anything, writes repo files, or is referenced by CI,
`go:generate`, or another script. Expect network failures rather than assertion failures.

| Script | What it does | Invocation |
|---|---|---|
| `check_headers.py` | Fetches `punkpeye/awesome-mcp-servers` README and prints its `##`/`###` section headers | `python3 scripts/check_headers.py` |
| `check_voltagent.py` | Fetches `VoltAgent/awesome-agent-skills` README; prints line count, headers, first list items | `python3 scripts/check_voltagent.py` |
| `fetch_test.py` | Probes four upstream READMEs, prints byte size and matched list-item count per source; swallows errors as `ERR` | `python3 scripts/fetch_test.py` |
| `parse_catalogs.py` | Parses the four upstream READMEs for `- [Title](github URL)` rows; prints totals and two samples | `python3 scripts/parse_catalogs.py` |
| `parse_skills.py` | Parses the VoltAgent skills list into `(name, url, description)` tuples; prints 15 | `python3 scripts/parse_skills.py` |
| `sample_voltagent.py` | Dumps lines 80–150 of the VoltAgent README for eyeballing | `python3 scripts/sample_voltagent.py` |

**Naming traps.** `check_headers.py` does **not** check source-file headers or license headers — no
such gate exists in the repository. `check_voltagent.py`/`parse_*.py`/`fetch_test.py` are probes,
not ingestion: the ingestion path they informed is `build_full_catalog.py`.

---

## Coverage summary (what is actually enforced)

- **Executed by CI on every push/PR:** `gen_hosts_ts.go` (the `static-checks` regeneration gate,
  followed by `git diff --exit-code` over the generated files), `deploy-pages.sh` (the `build-web`
  job's `Package and Audit the Deploy Bundle` step, so the export, the byte-for-byte release
  materialization, the leak audit and the Pages budget check run on each change) — which in turn
  runs `audit-pages-dist.sh` and `check_pages_limits.py` — and `check_catalog_coherence.py` (its own
  `build-web` step, before the build), in addition to the syntax steps `bash -n scripts/*.sh` and
  `python3 -m py_compile scripts/*.py` (byte-compile, which does not execute anything) and the npm
  wrapper tests (`cd npm && npm test`, a `static-checks` step).
- **Executed by the release workflow:** `build-release.sh`.
- **Manual-only:** `build_full_catalog.py`, `snapshot_store.py` (its self-test),
  `check_ci.py`, the six research probes,
  `migrate_dataset_transport.py`, and `audit-pages-dist.sh` (when run directly).
  (Not a script, but the same workflow: the release/publication step
  `go run ./cmd/litespm catalog build --out web/public` is also manual, and `deploy-pages.sh` runs
  its `-materialize` form on every packaging run.)
- **Known drift:** none outstanding for the host registries — `gen_hosts_ts.go` emits **81** skill
  targets from `skills.AgentTargets()` and the committed `web/data/skill-targets.json` lists the
  same 81, so the CI regeneration gate passes.
- **Assertion-less (never fail on bad content):** `build_full_catalog.py` (no row/schema checks of
  its own — validation happens fail-closed later in `catalogbuild.ParseDataset` at release build
  time), `fetch_test.py` (always exits 0), and the six research probes.
- **The deployed catalog dataset producer:** `build_full_catalog.py`, manually run. Publication of
  the pointer/release tree is `litespm catalog build`; see the D4 note above and `ARCH/31` §4.3.
