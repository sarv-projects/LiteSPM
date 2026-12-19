# Delivery Plan & Quality Gates

> **Status:** informative, per [ARCH/00 §1](00-INDEX.md#1-document-status--precedence). This document
> plans delivery; it does not certify state. Every "current" statement below cites
> [STATUS.md](../STATUS.md) (the single source of truth) or the file that demonstrates it, and uses
> the vocabulary of [ARCH/31 §2](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md#2-evidence-vocabulary-binding-repo-wide).
>
> **Snapshot basis:** reconciled against commit `386aebd` (2026-10-21). Catalog figures are read as
> dated, not as current, per [ARCH/00 §1](00-INDEX.md#1-document-status--precedence).

## 1. Staged Delivery Methodology

To ensure stability and prevent architectural regressions, LiteSPM follows a **9-phase** delivery sequence (Phase A through Phase I). Each phase begins in a **Proposed** state and advances to **Verified** and **Accepted** only when automated quality gates and test suites pass.

**Phase-count reconciliation.** The count is nine — Phase A through Phase I — and that is what
[ARCH/00 §2](00-INDEX.md#2-document-registry) records for this document and what
[TODO.md](../TODO.md) tabulates, phase by phase, with acceptance evidence per row. (The README
used to carry that table; it is now a public-facing document and defers to `STATUS.md` for
per-subsystem state and `TODO.md` for the phase backlog.) There is no second,
differently-numbered phase scheme in the architecture set; the *ordered forward backlog*
([ARCH/31 §12](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md#12-ordered-backlog), phases 0–9) is a
separate, later ordering of future work and does not renumber these phases.

```text
[Phase A] Architecture Freeze & Schemas
    │
    ▼
[Phase B] Domain, SQLite Storage & Local IPC
    │
    ▼
[Phase C] Source Ingestion & Static Catalog Builder
    │
    ▼
[Phase D] Safe Extraction, DFS Resolver & Skill Store
    │
    ▼
[Phase E] Process Supervision, Bridge Shim & Host Adapters
    │
    ▼
[Phase F] MCP Protocols (Streamable HTTP), Secrets & OAuth
    │
    ▼
[Phase G] Marketplace Federation, In-Agent /marketplace & CLI TUI
    │
    ▼
[Phase H] Cross-Platform Build, Conformance & Packaging
    │
    ▼
[Phase I] Golden Fixtures, Self-Update & Migrations
```

### 1.1 Where each phase actually stands

Highest honest state per phase, with the subsystem rows that back it in [STATUS.md](../STATUS.md):

| Phase | Highest honest state | Blocking gap (STATUS citation) |
|---|---|---|
| A — Architecture Freeze & Schemas | `DESIGNED` | `ARCH/00`–`ARCH/38` exist; the specification is written, not verified |
| B — Foundations, Storage & IPC | `TESTED` | `domain` / `state` / `ipc` tests bind; no independent falsification pass yet (STATUS §1) |
| C — Static Catalog & Discovery | `SHIPPED` for the compiler, `catalog build` and `catalog sync` | the release tree is published and `catalog sync` was verified against the live origin; the committed pointer names **`rel-2026-12-14-01`** (sequence 156, 68,998 items, sharded), the canonical origin serves `rel-2026-12-10-01` (sequence 155), and the legacy Worker serves `rel-2026-10-21-01` (sequence 151, 69,376 items — probe 2026-12-14). The origin holds the current release only, so an older release now 404s. `index.json`/`shards/` remain `DESIGNED`; transport sharding is `IMPLEMENTED` (STATUS §2) |
| D — Extraction, Resolver & Skills | `WIRED` (resolver, skills, plugin, MCP); `IMPLEMENTED` (archive install engine); `TESTED` (artifact) | skills, MCP servers and pinned-source plugins install end to end through `/marketplace`; the archive engine still has no production caller, because a skill is files, a server is a config entry and a plugin is a fetched tree (STATUS §3) |
| E — Supervision, Bridge & Hosts | `WIRED` for hosts; `IMPLEMENTED` for provider runtime | provider rows are written at install time (`m4` closed 2026-10-13, `state.SaveProviderExec` inside the install transaction); `autostart` stays `0`, so nothing starts a provider at boot (STATUS §4) |
| F — MCP profiles, Secrets & OAuth | `WIRED` (secrets, mcpclient, auth) | `mcpclient`'s first production importer is `internal/discover`; `auth`'s is `litespm auth login/status/logout` (STATUS §1, §4) |
| G — Marketplace, `/marketplace`, wizard | `WIRED` for read tools and the web marketplace | `request_install` completes for skills, MCP servers and pinned-source plugins; all thirteen bridge tools answer, `get_invocation`/`cancel_invocation` from the invocation registry (STATUS §3, §4) |
| H — Build, Conformance & Packaging | `IMPLEMENTED` | the npm installer is fail-closed on every path: it verifies the release's Sigstore bundle against a signer identity pinned in code (signature, Fulcio chain, CT-log SCT, Rekor inclusion promise via sigstore-js) **and** cross-checks the published SHA-256 listing, discarding the download on a missing bundle, an unparseable bundle, a wrong signer, a wrong issuer, a mismatch, a truncated transfer or an unexpected redirect. `npm test` pins each refusal and asserts the packed tarball is exactly the `files` allowlist with the shipped installer byte-identical to the reviewed source; `LICENSE`/`NOTICE` are listed and staged by `release.yml` before publish (STATUS §1) |
| I - Fixtures, Self-Update & Migrations | `WIRED` (self-update) / `TESTED` (state) | self-update verifies SHA-256 fail-closed and requires the release's keyless Sigstore bundle by default; `LITESPM_ALLOW_UNSIGNED_RELEASE=1` is an explicit opt-out for pre-signing tags only; `v0.4.0` (2026-10-11) is the first tag to publish bundles for every asset (STATUS ?1) |

**Not yet true, and not claimed here:** provider autostart; provider health states, restart and
cross-provider fallback (`ARCH/34`); an archive-engine caller (`archive/zip` installs); a TUF-style
catalog signing root;
bundle verification in the npm installer; and any isolation level beyond process supervision.
Several items this paragraph used to list are now true and are stated as such above: the release
tree is published and `catalog sync` succeeds against the live origin; an agent-driven install
completes for skills and MCP servers; provider rows are written at install time; a project
manifest + lockfile exist; releases are signed (`v0.4.0`, 2026-10-11); and runtime policy is
enforced at invocation ([STATUS.md](../STATUS.md), "Not yet true, and not claimed").

---

## 2. Phase Breakdown and Acceptance Gates

Each gate below is stated as written when the phase was planned, then assessed against STATUS. A gate
that is not met is **not** met, regardless of how much of the deliverable exists.

### Phase A: Architecture Freeze & Schemas (Prerequisite)
*   **Deliverables:**
    *   Author normative LLD specifications `ARCH/10` through `ARCH/38` (the index was `ARCH/10`–`ARCH/24` when this plan was first drafted; `ARCH/25`–`ARCH/31` are contract/status documents and `ARCH/32`–`ARCH/38` are `DESIGNED` addenda).
    *   Draft 2020-12 JSON Schemas for `listing`, `version`, `source`, `install-plan`, `catalog-release`, `errors` — all six exist under `schemas/`.
    *   Publish hostile archive test fixtures and golden host configuration files (`fixtures/hosts/`, `fixtures/source/`).
*   **Gate:** all schema validation suites pass; no unresolved architectural questions remain.
*   **Current state:** the documents and schemas exist (`DESIGNED`). The schema half of the gate is
    met: `internal/schemacheck` validates a marshalled `domain.InstallPlan` against
    `schemas/install-plan.schema.json` (`TestInstallPlanValidates`,
    `internal/schemacheck/contracts_test.go`), and the Go type and the schema are the same shape
    ([ARCH/06 §2.2](06-API-CONTRACTS.md#22-schema-alignment-go-type--schemastinstall-planschemajson)).
    The second half — no unresolved architectural questions remain — is **not** met:
    `ARCH/18` §1–§2's `index.json`/`shards/`/`items/` tree is specified and never emitted, and
    `ARCH/33` §6's update routing is still `DESIGNED` ([STATUS.md](../STATUS.md) §2, §5). `D4` was
    adjudicated on 2026-10-19 and is no longer contested
    ([ARCH/07 D-022](07-DECISIONS.md#d-022-canonical-catalog-builder-is-the-go-catalogbuild-d4--contested-open)).

### Phase B: Foundation & Storage Layer
*   **Deliverables:**
    *   `internal/domain`: pure types, canonical JSON (RFC 8785), SHA-256 hashing.
    *   `internal/config`: platform-standard paths across Windows, macOS, and Linux, plus legacy-name adoption.
    *   `internal/state`: SQLite 3 in WAL mode, migration runner, 22 relational tables (verified: 22 `CREATE TABLE` statements in `internal/state/migrations/001_initial_schema.sql`, including `auth_profiles` and `operation_trees`).
    *   `internal/ipc`: Windows Named Pipe and Unix domain socket JSON-RPC 2.0 transport.
*   **Gate:** unit coverage on pure domain types; migration tests pass forward and backward; IPC throughput shows sub-millisecond local latency.
*   **Current state:** `TESTED` (STATUS §1) — `domain`/`state`/`ipc` contract and recovery tests bind, and the daemon halts on recovery failure with `Fatal: startup recovery failed` → **exit 1** (`cmd/litespm/main.go:1173-1175`; `70` is a `doctor` category code, `ARCH/20` §2). The explicit numeric coverage and latency targets are **not** recorded as measured results anywhere in the repository (`TODO.md` `LPSM-B001`: CI runs no coverage gate); treat them as still to be demonstrated.

### Phase C: Static Catalog & Discovery Plane
*   **Deliverables:**
    *   `internal/source`: source adapters for the official MCP registry, agent skills, and five marketplaces — 8 adapters, `IMPLEMENTED` with test-only callers (STATUS §2).
    *   `internal/catalogbuild`: deterministic compiler emitting `v1/current.json` + `v1/releases/<id>/{listings,versions,manifest}.json` — `TESTED`, non-test caller `litespm catalog build` (STATUS §2).
    *   `internal/catalog`: client release fetcher with pointer→manifest→listings digest verification and local index — `SHIPPED` (verified syncing against the live origin 2026-10-05; re-verified 2026-10-21 against `rel-2026-10-21-01`).
    *   Deployment workflow with strict dist allowlist (`scripts/deploy-pages.sh`, including the `_headers` cache policy).
*   **Gate:** two successive builds from identical fixtures are byte-for-byte identical; public deployment reveals zero private repository files.
*   **Current state:** byte-determinism is demonstrated for the Go compiler
    (`TODO.md` `LPSM-C002`), the deploy allowlist/leak audit exists (`deploy-pages.sh`), and the
    **user-visible gate — a `catalog sync` that succeeds against the live origin — passes**
    (verified 2026-10-05: release `rel-2026-10-05-01`, 5,814 indexed — that tree has since been replaced, so the figures record that run; the committed pointer now names `rel-2026-12-14-01`, sequence 156, 68,998 indexed, re-verified by the parity harness 2026-12-14; STATUS §2).
    Two builders remain in tree, and the split between them is now the adjudicated shape of D4
    (2026-10-19: Python ingests the dataset, the Go builder publishes the pointer and the tree —
    [ARCH/07 D-022](07-DECISIONS.md#d-022-canonical-catalog-builder-is-the-go-catalogbuild-d4--contested-open)).

### Phase D: Safe Artifact Extraction & Skill Management
*   **Deliverables:**
    *   `internal/artifact`: bounded spooling and extraction enforcing the documented caps — 256 MiB download, 1 GiB extracted, 20,000 files, 128 MiB per file, 1,024-byte paths, case-fold checks, and (2026-10-19) the 100:1 compression-ratio bound of `ARCH/05` §2.1, applied while the tree is written, canonical tree digests, path-traversal rejection — `TESTED` (STATUS §3). The 100:1 compression-ratio (zip-bomb) check **is implemented and enforced**: `internal/artifact/extractor.go` compares the bytes written so far against the archive's own compressed size in `checkCompressionRatio` and refuses past 100:1, on the zip and the tar.gz path alike, pinned by `internal/artifact/ratio_test.go` — so `ARCH/05` §2.1's "Yes — `WIRED`" (2026-10-19) stands and this document's earlier "not implemented" no longer applies.
    *   `internal/resolver`: pure dependency resolver with constraint intersection and cycle detection — `WIRED` (STATUS §3).
    *   `internal/install`: two-phase atomic staging, CAS rollback, SQLite commit — `IMPLEMENTED`; refuses an `Execute` with neither `TreeSource` nor `ArchiveSource` (`internal/install/engine.go:204-207`).
    *   `internal/skills`: atomic skill install/update/remove with provenance ledger — `WIRED` (STATUS §1).
*   **Gate:** extraction harness rejects hostile zip-slip, zip-bomb, and symlink-escape fixtures; aborted installations leave zero orphaned files.
*   **Current state:** traversal/symlink/case-collision/size rejections are exercised by unit tests,
    the zip-bomb half of the gate now holds as well (`checkCompressionRatio`,
    `internal/artifact/extractor.go`, 2026-10-19), and rollback is recovery-tested (`TESTED`). The
    archive engine still has no production caller to abort: skills install end to end as files, MCP
    servers as config entries, and plugins as a fetched pinned tree (STATUS §3).

### Phase E: Process Supervision, Bridge Shim & Host Adapters
*   **Deliverables:**
    *   `internal/provider`: process supervisor — Windows Job Object (kill-on-close only), Unix process group + `PR_SET_PDEATHSIG` / watchdog pipe. No cgroups and no resource caps ([ARCH/05 §1](05-SECURITY.md#1-core-security-invariant)).
    *   `internal/policy`: 17-action effect taxonomy and approval engine with effect provenance.
    *   `internal/bridge`: stdio MCP shim exposing the 13 Bridge tools.
    *   `internal/host`: adapter framework with automated config discovery — 6 bespoke + 46 generic `BridgeTarget`s (52 total) plus 81 skill targets, **MCP-entry merge only** (STATUS §1).
*   **Gate:** terminating the daemon terminates all child provider processes; host adapters merge Bridge entries into golden fixtures without altering unrelated keys.
*   **Current state:** host merge is `WIRED` and backup/inverse (`host remove`) exist; provider
    lifecycle is `IMPLEMENTED` — provider rows are now written at install time (`m4` closed
    2026-10-13), but `autostart` stays `0` and nothing starts a provider at boot, so the
    daemon-termination gate has no production child process to observe (STATUS §4).

### Phase F: MCP Protocol Profiles, Secrets & OAuth
*   **Deliverables:**
    *   `internal/mcpclient`: dual-protocol client (2026-07-28 Streamable HTTP; 2025-11-25 legacy) — `WIRED`; its first production importer is `internal/discover` (STATUS §4).
    *   Capability schema fingerprinting and drift invalidation — `IMPLEMENTED` and reachable: `litespm grant` writes `capability_grants` and `internal/discover` writes provider/capability rows, so a real invocation can trigger a drift refusal ([ARCH/05 §5](05-SECURITY.md#5-capability-schema-drift-defense)); the denial is recorded to `audit_events` by `recordAudit` (wired 2026-10-13, STATUS §1).
    *   `internal/secrets`: native OS keystore backends (DPAPI `master.key`, macOS Keychain, `secret-tool`), fail-closed open — `WIRED` (STATUS §1).
    *   `internal/auth`: OAuth 2.0 PKCE loopback broker — `WIRED`; the production caller is `litespm auth login/status/logout` (`cmd/litespm/auth.go`), and a remote invocation reads the stored profile (`internal/discover/auth.go`) (STATUS §4).
*   **Gate:** dual-protocol conformance passes against mock MCP servers; synthetic canary tokens confirm zero secret leaks in logs, database dumps, or error responses.
*   **Current state:** secrets open fail-closed and the doctor runs a canary round-trip, but the
    conformance gate runs only inside tests; `mcpclient` **is** reachable from a production path
    (`internal/discover`, STATUS §4 — stdio for a launched server, the HTTP/legacy profiles for a
    remote endpoint entry), and `internal/auth` is reachable too (`litespm auth login/status/logout`).

### Phase G: Marketplace Federation, In-Agent `/marketplace` & CLI TUI
*   **Deliverables:**
    *   Federated marketplace adapters for Claude Code, Codex, and Grok Build manifests (rejecting `command` sources) — `IMPLEMENTED`, test-only (STATUS §2).
    *   Interactive setup & management wizard (`litespm` with no arguments opens `runSetup`,
        `cmd/litespm/main.go:53-61`; `litespm setup --agent <host-id>` is the non-interactive form,
        `:537-578`; the wizard itself is `cmd/litespm/wizard.go`). The *first-class* TUI is
        a separate, `DESIGNED` deliverable ([ARCH/37](37-TUI-AND-COMPLETION.md)).
    *   In-agent `/marketplace` workflow over the 13-tool Bridge surface, plus per-agent marketplace commands written by setup (ARCH/16 §5).
    *   `internal/doctor`: 10 checks, `--repair`, category exit codes — `WIRED` (STATUS §1).
*   **Gate:** `litespm` allows agent selection and configuration; agents can invoke `/marketplace` to search and propose installations.
*   **Current state:** search/plan/skill-read tools resolve and propose; the install action
    completes for skill and MCP-server listings (skills ledger / host-config registration) and for
    plugins with a pinned source (fetched tree, portable components installed). A plugin with no
    fetchable pinned source fails closed, and one whose extras have no adapter needs the
    `allowPartial` acknowledgement (STATUS §3).

### Phase H: Cross-Platform Build, Conformance & Packaging
*   **Deliverables (matching `.github/workflows` as it exists):**
    *   **`scripts/build-release.sh` cross-compiles six targets** — `windows/amd64`, `windows/arm64`, `linux/amd64`, `linux/arm64`, `darwin/amd64`, `darwin/arm64` — and emits `SHA256SUMS.txt`.
    *   **`.github/workflows/ci.yml`** (push/PR to `main`): `static-checks` (gofmt, `go vet ./...`, `bash -n scripts/*.sh`, `py_compile` of Python scripts, `node --check` of the two npm entry points, `npm test`, the dataset-reproduces-the-released-tree check, and the generated-host-data gate); `test-go` (`go test -race ./...` on Ubuntu and macOS, `go test ./...` on Windows); `build-web` (catalog coherence, Node 20, `bun install --frozen-lockfile`, `tsc --noEmit`, `npm run lint` including the secret/truth gates, `next build`, and the `.next/standalone/server.js` assertion). Go version: 1.26.
    *   **`.github/workflows/release.yml`** (tags `v*`, Ubuntu only): `go test ./...`, `scripts/build-release.sh`, Next.js **standalone** web build, GitHub Release with `release-assets/*` (binaries + `SHA256SUMS.txt` + `litespm-web-standalone.tar.gz`), npm version/tag equality check, staging `LICENSE`/`NOTICE` into `npm/`, then `npm publish --provenance` only when `NPM_TOKEN` is set. The web archive is built from `web/.next/standalone`, excludes every `.env*`, and refuses to publish if one is present.
    *   npm distribution package (`litespm`) with the platform-binary `postinstall` installer.
*   **Gate:** full CI matrix green across Windows, Ubuntu, and macOS runners; npm package boots via `npx litespm`.
*   **Current state:** the CI matrix above is the matrix — there is no separate macOS/Windows
    *release* build job (release binaries come from the Ubuntu cross-compile script). Packaging
    caveat that remains open: the published tarball listing is unproven until the next publish
    (`LICENSE`/`NOTICE` are in the `files` allowlist and staged by `release.yml`; `npm test`
    now packs the tarball and asserts its exact contents and the shipped installer's digest).
    A missing checksum entry is **not** a caveat: `verifyDownloadedBinary` refuses it
    (`npm/scripts/install-binary.js`), and neither is the installer's publisher authentication:
    it verifies the release's Sigstore bundle against a pinned identity and refuses by default.

### Phase I: Golden Fixtures, Self-Update & Migrations
*   **Deliverables:**
    *   Golden host-configuration fixture corpus (`fixtures/hosts/`, `fixtures/source/`).
    *   `self-update` with fail-closed SHA-256 verification, signature-required-by-default Sigstore bundle verification, downgrade guard, and atomic replace (`internal/update`) - `WIRED`. `LITESPM_ALLOW_UNSIGNED_RELEASE=1` is the explicit checksum-only opt-out for pre-signing tags; `v0.4.0` is the first tag to publish bundles for every asset.
    *   Transactional migrations with downgrade prevention (`internal/state/migrations.go:57` → `LPSM-STATE-VERSION-INCOMPATIBLE`).
*   **Gate:** fixture-backed adapter tests pass offline; update without a published checksum is refused; higher-schema databases halt.
*   **Current state:** the three stated checks hold. Signed releases **are** shipped — `v0.4.0`
  (2026-10-11) published a keyless bundle for every asset and the updater verifies it; what remains
  `DESIGNED` is the TUF-style catalog envelope ([ARCH/36 §4](36-ENTERPRISE-POLICY-AND-AUDIT.md)).
  The npm installer verifies the same bundle against the same pinned identity, so publisher
  authentication is no longer a gap there ([SECURITY.md](../SECURITY.md)).

---

## 3. Explicitly Deferred Features (Non-Goals for v1)

Deliberately excluded from the initial release to maintain architectural focus and security:

*   Hosted cloud execution or proxying of third-party MCP servers.
*   Cloud-hosted credential brokering or SaaS token management.
*   Dynamic, third-party executable adapter scripting.
*   General SAT dependency solvers with backtracking.
*   Native connector runtimes for proprietary SaaS APIs — the existing `internal/connector` package was **deleted** under decision `D1` ([ARCH/07 D-021](07-DECISIONS.md#d-021-delete-the-connector-package-re-wiring-requires-a-new-decision)); any future connector executor starts from the [ARCH/29](29-CONNECTOR-SYSTEM-DESIGN.md) design record and a fresh `D1` decision.
*   User telemetry, tracking, or popularity ranking metrics.
*   Silent automatic extension updates by default.
*   Full OS kernel sandboxing claims without platform sandbox integration — no tier is declared yet (`DESIGNED`, [STATUS.md](../STATUS.md) §5).

### 3.1 The `DESIGNED` backlog this plan does not schedule

The items above are *non-goals*. Separately, a large set of features is specified but not built;
they are scheduled in [ARCH/31 §12](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md#12-ordered-backlog)
(phases 1–9, each with a real-workflow gate) and specified in `DESIGNED` documents: manifest +
lockfile + frozen install + interop ([ARCH/32](32-MANIFEST-LOCK-INTEROP.md)), deployment ledger +
three-way reconciliation ([ARCH/33](33-DEPLOYMENT-LEDGER-RECONCILIATION.md)), provider health +
circuit breaker + cross-provider fallback ([ARCH/34](34-RUNTIME-INVOCATION-RECEIPTS.md) — its
capability registry, invocation engine and receipt chain are `WIRED` since 2026-10-19), profiles + capability
leases ([ARCH/35](35-PROFILES-AND-CAPABILITY-LEASES.md)), policy inheritance + `policy explain` +
`audit --ci`/SARIF + advisories/quarantine + TUF/SBOM/Sigstore/SLSA + air-gapped bundles
([ARCH/36](36-ENTERPRISE-POLICY-AND-AUDIT.md)), and TUI/dashboard/completion/`why`
([ARCH/37](37-TUI-AND-COMPLETION.md)). Their status rows live in
[STATUS.md](../STATUS.md) §5–§6; this delivery plan neither advances nor claims them.
