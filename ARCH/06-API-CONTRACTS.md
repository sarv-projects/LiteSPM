# API and Package Contracts

> **Precedence and status.** [ARCH/00](00-INDEX.md#1-document-status--precedence) ranks this
> document with the data/state/schema contracts. Evidence states are defined by
> [ARCH/31 §2](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md#2-evidence-vocabulary-binding-repo-wide);
> where a contract here disagrees with [STATUS.md](../STATUS.md), STATUS wins. Sections below state
> the **current** code shape first and the **target** shape second. Where the two differ, they are
> labelled as a known mismatch — this document never claims conformance it cannot demonstrate.
>
> **Snapshot basis:** reconciled against commit `dc02df0f` (2026-12-14). The committed pointer is
> `rel-2026-12-14-01` (sequence 156, 68,998 items); the canonical origin serves
> `rel-2026-12-10-01` (sequence 155) and the legacy Worker serves `rel-2026-10-21-01`
> (sequence 151, 69,376 items).

## 1. Static Catalog API (v1)

Public discovery metadata is distributed as immutable HTTPS static JSON served from a Cloudflare
Worker static-assets deployment (`wrangler.toml`); the origin the client defaults to is
`https://litespm-web.sarveshbh-2022.workers.dev` (`internal/config/config.go:22`).

### 1.1 Endpoint inventory — what exists, what reads it, what the origin serves

| Path | Emitted by | Read by | State |
|---|---|---|---|
| `/v1/current.json` | `internal/catalogbuild.CompileRelease` (`compiler.go:172`) — the Go builder owns the pointer, the release id and the sequence (`scripts/build_full_catalog.py` writes the dataset stats only) | `catalog.Client.FetchCurrent` (`internal/catalog/client.go:93`) | Served: **200** |
| `/v1/releases/{id}/manifest.json` | `catalogbuild` (`compiler.go:150`) | `catalog.Client.FetchManifest` (`client.go:302`) | Served: **200** |
| `/v1/releases/{id}/listings.json` | `catalogbuild` (`compiler.go:101`) | `catalog.Client.FetchListings` (`client.go:346`), digest-verified against the manifest | Served: **200** |
| `/v1/releases/{id}/versions.json` | `catalogbuild` (`compiler.go:117`) | `catalog.Client.FetchVersions` (`client.go:407`), digest-verified against the manifest — the only place a listing's launch line is published | Served: **200** |
| `/v1/releases/{id}/metadata.json` | — | — | **`DESIGNED`** (ARCH/18 §2); compiler does not emit it |
| `/v1/releases/{id}/index.json` | — | — | **`DESIGNED`** (ARCH/18 §1–§2); not emitted |
| `/v1/releases/{id}/shards/{kind}/{cat}.json` | — | — | **`DESIGNED`** (ARCH/18 §1–§2); not emitted |
| `/v1/releases/{id}/items/{encoded-id}.json` | — | — | **`DESIGNED`** (ARCH/18 §1–§2); not emitted |

`litespm catalog sync` reads the first four paths in order (`internal/catalog/client.go`,
`Sync` → `fetchCurrent` → `fetchManifest` → `fetchListings` → `fetchVersions`).
Against the live origin it succeeds today (probe 2026-10-21):

```text
200  /v1/current.json
200  /v1/releases/rel-2026-10-21-01/manifest.json
200  /v1/releases/rel-2026-10-21-01/listings.json
200  /v1/releases/rel-2026-10-21-01/versions.json
```

So the sync path is `SHIPPED` ([STATUS.md](../STATUS.md) §2,
[ARCH/31 §4.2](31-COMPETITIVE-LANDSCAPE-AND-ROADMAP.md#42-the-published-catalog-and-the-client-read-different-files--the-sync-path-is-dead-at-the-origin)
— the defect it records was closed on 2026-10-05).
What the current code reads and writes is the `/v1/releases/<id>/{manifest,listings,versions}.json`
layout — `internal/catalog/client.go` and `internal/catalogbuild/compiler.go` agree on it, and
`TestReleasePathContractPinsDocumentedLayout` (`internal/catalog/catalog_test.go:217`) pins both the
builder's emitted keys and the client's requested paths to that layout while rejecting the
un-namespaced `releases/<id>/…` form. What is still missing is `index.json`/`shards/`/`items/`
(`ARCH/18` §1–§2, `DESIGNED`) — not a published tree or a client path.

### 1.2 Active Release Pointer (`/v1/current.json`)

Shape as typed by `catalogbuild.CurrentPointer` (`internal/catalogbuild/compiler.go:35-43`):

```json
{
  "schemaVersion": 1,
  "releaseId": "rel-2026-12-14-01",
  "sequence": 156,
  "manifestDigest": "sha256:ca4d8b279b70fde3b17f7879701c95fad788220fbebb0d9637e3bfd4bc8d06be",
  "itemCount": 68998,
  "createdAt": "2026-12-14T07:27:33Z"
}
```

*(The values above are the committed pointer `web/public/v1/current.json` at 2026-12-14. The
canonical origin still serves sequence 155; a deploy advances it.)*

*   **Cache Policy:** `Cache-Control: public, no-cache, must-revalidate`, written into a deploy-time
    `_headers` file by `scripts/deploy-pages.sh:31-42` — implemented, not aspirational.
*   **No `$schema` field exists.** Earlier revisions of this document showed a `$schema` URI of
    `https://litespm.dev/schemas/v1/catalog-pointer.schema.json`; that file is **not** in `schemas/`,
    and neither `CurrentPointer` nor the live pointer carries the field.
*   **Known mismatches with the live file:** none as of the 2026-10-21 pointer. The three that stood
    earlier are closed by the Go builder taking sole ownership of the pointer:
    1. the live `manifestDigest` is now the SHA-256 of the release's `manifest.json`, exactly what
       `CurrentPointer.ManifestDigest` documents (`internal/catalogbuild/compiler.go:60`) — the
       dataset digest is a different field in `web/data/release.json` (`datasetDigest`), not the
       pointer's;
    2. the live pointer carries `schemaVersion` (`1`), so the Go field no longer unmarshals to `0`;
    3. the live pointer carries no `advisories`, `totalCapabilities`, `mcpServersCount`,
       `agentSkillsCount`, `pluginsCount` or `hostCompatibility` — those dataset stats live in
       `web/data/release.json`, which the site imports at build time
       (`scripts/build_full_catalog.py`).

### 1.3 Immutable Release Files (`/v1/releases/{release-id}/...`)

*   **Cache Policy:** `Cache-Control: public, max-age=31536000, immutable` for `/v1/releases/*`
    (`scripts/deploy-pages.sh:31-42`).
*   **Integrity Guarantee:** the client verifies `listings.json` against `manifest.json` before
    accepting it (`internal/catalog/client.go:153-189`).
*   **Availability:** built in-repo (`litespm catalog build`, end-to-end tested) and
    **published** — the live origin serves the whole tree (verified 2026-10-21, STATUS §2).

---

## 2. InstallPlan Contract

One shape: the Go `domain.InstallPlan` (`internal/domain/models.go:500-524`) **is** what
`schemas/install-plan.schema.json` describes. The schema was realigned to the Go struct (the daemon
is what ships), so the two no longer disagree, and `internal/schemacheck` now fails a test on drift
(`internal/schemacheck/contracts_test.go`, `TestInstallPlanValidates`). This plan is what
`resolver.prepare_plan` builds, hashes, persists and returns, and what `install.execute` re-verifies
before it acts — hash and expiry at `internal/install/engine.go:105-120`, artifact source at
`:204-207`.

*   **(a) Go `domain.InstallPlan`** — the marshalled, persisted, hashed shape documented in §2.1.
*   **(b) `schemas/install-plan.schema.json`** — Draft 2020-12, `$id`
    `https://litespm.dev/schemas/v1/install-plan.schema.json`, `additionalProperties: false`. It
    now mirrors (a); see §2.2.

### 2.1 Current shape (Go serialization)

```json
{
  "schemaVersion": 2,
  "planId": "plan_7Q2K4M9B5X3T8V6R1D0F9H2J7N",
  "planHash": "sha256:4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b",
  "createdAt": "2026-10-05T09:15:00Z",
  "expiresAt": "2026-10-05T09:30:00Z",
  "catalogReleaseId": "",
  "request": {
    "listingId": "mcp:builtin:postgresql",
    "requestedVersion": "1.4.0",
    "targetScope": "user"
  },
  "resolved": {
    "version": "1.4.0",
    "artifacts": []
  },
  "effects": ["package.install"],
  "preconditions": {},
  "approval": { "channel": "", "decision": "" }
}
```

Notes on that serialization:

*   `planId` is `plan_` + 26 Crockford base32 symbols, matching `^plan_[0-9A-Za-z]{26}$`
    (`cmd/litespm/main.go:2673-2687`).
*   For a project-scope plan, `request.workspaceId` and `request.projectRoot` are populated
    (`ws_` + 16 hex of `sha256(absolute project root)`; ARCH/10 §2.5). Both sit inside `request`,
    which the plan hash covers, so the approval binds the workspace as well as the listing — and
    `install.execute` re-derives the root from the sealed plan rather than from a fresh argument.
    `resolver.prepare_plan` refuses `scope=project` without a resolvable `projectRoot` (`-32602`)
    instead of silently resolving against the daemon's working directory.
*   `catalogReleaseId` is emitted empty today — `buildInstallPlan` never sets it.
*   `preconditions` and `approval` marshal to empty objects because every field inside them is
    `omitempty` (`internal/domain/models.go:460-473`); a plan built by `buildInstallPlan` populates
    none of them.
*   Neither the Go struct nor the schema carries `collisions`/`warnings`; earlier revisions of the
    schema declared them, and they are now removed.
*   Plan lifetime is 15 minutes from creation (`cmd/litespm/main.go:2822`).

### 2.2 Schema alignment: Go type ≡ `schemas/install-plan.schema.json`

The schema no longer describes a divergent "target". It was rewritten to the Go shape — `effects` is
an array of strings, `preconditions` is an object (`filesystemPaths`/`portsAvailable`/
`runtimesFound`/`diskSpaceBytes`), `approval` carries `channel`/`decision`, `requestedAccess` and
`providerLaunches` mirror their structs, and the phantom top-level `collisions`/`warnings` are gone.
`internal/schemacheck` validates a marshalled `domain.InstallPlan` against the schema in
`TestInstallPlanValidates` (`internal/schemacheck/contracts_test.go`), so any future drift fails the
test rather than becoming a documentation footnote. Consumers keep using the Go shape — which is now
also the schema's shape.

### 2.3 Cryptographic Plan Hashing Rule (matches the code)

`planHash` is `sha256:` + hex of the RFC 8785 canonical JSON of the execution fields
(`internal/domain/canonical.go:19-57`): `schemaVersion`, `catalogReleaseId`, `request`, `resolved`,
`effects`, `preconditions`, plus `sourceSnapshots`, `hostChanges`, `providerLaunches`,
`requestedAccess` when non-nil. Volatile fields `planId`, `createdAt`, `expiresAt` are excluded, as
are `planHash` itself and `approval` — approval is the record that binds **to** `planHash`. The
install engine re-verifies hash and expiry before doing any work
(`internal/install/engine.go:105-120`).

---

## 3. Local Daemon IPC Contract (JSON-RPC 2.0)

Local Bridge shims, CLI sessions, and the diagnostic doctor interact with the daemon over a
versioned JSON-RPC 2.0 stream (Windows Named Pipe or Unix domain socket). Messages are
newline-delimited and bounded at 16 MiB (`internal/ipc/protocol.go:25-27,76-168`).

### 3.1 Initial Handshake (`daemon.handshake`)

Field names follow `internal/ipc/protocol.go` (`HandshakeParams`/`HandshakeResult`) and
[ARCH/11 §3.1](11-LOCAL-RUNTIME-IPC.md):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "daemon.handshake",
  "params": {
    "clientVersion": "1.0.0",
    "clientKind": "bridge",
    "hostId": "claude-code",
    "pid": 12345
  }
}
```

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "daemonVersion": "0.3.0",
    "protocolVersion": "2026-07-28",
    "pid": 54321,
    "peerAuth": {
      "verified": true,
      "method": "SO_PEERCRED",
      "uid": 1000,
      "pid": 12345
    }
  }
}
```

There is **no `sessionId`, `clientType`, or `protocolVersion` request field** — the request uses
`clientKind`, and protocol version is returned, not proposed. `clientKind` is required; an empty
handshake is `-32602`. The handler is the baseline handshake in `internal/ipc/server.go` and
accepts any well-formed handshake without version gating (version gating, and the
`LPSM-IPC-VERSION-INCOMPATIBLE` code, are `DESIGNED`; the only `LPSM-IPC-*` constant today is
`LPSM-IPC-DAEMON-UNREACHABLE`).

**Enforcement:** the server refuses every method except `daemon.handshake` (and the
`$/cancelRequest` notification) with `-32001` (`CodeUnauthorized`) until a handshake has succeeded
on that connection. A connection must complete it within 10 s and may then sit idle for at most
30 min before the server closes it (per-connection read deadlines, `SetTimeouts`). At most 64
handlers run at once; further requests get `-32004` (`CodeRateLimited`). `ipc.Client.Call` performs
the handshake lazily before its first call (identity set with `SetIdentity`; the bridge shim sets
`bridge` + its host id), and reports the real build version (`internal/buildinfo.Version`, set from
the ldflags-injected `main.Version`), not a literal.

**Peer authentication:** the handshake gates *protocol order*, and its result reports how the
connection was authenticated. After `Accept`, the server obtains the peer's kernel credentials
(Linux `SO_PEERCRED`; macOS `LOCAL_PEERCRED`/`LOCAL_PEERPID`) and **refuses** a connection whose
uid differs from the daemon's — first request answered with `-32001`, then closed — so on those
platforms `peerAuth.verified` is `true` with the mechanism and uid, not a mere local-user
assumption. Where no credential mechanism exists (in-memory pipes, unix GOOS without a wired
mechanism, Windows' owner-only pipe DACL) `peerAuth.verified` is `false` **with the reason**,
never a silent claim of verification. Socket/pipe permissions remain the outer boundary
([ARCH/11 §2.2](11-LOCAL-RUNTIME-IPC.md) has the per-platform table).

### 3.2 Supported IPC Methods (20 application handlers; `daemon.handshake` is §3.1)

Status column = highest honest state per [STATUS.md](../STATUS.md) §1/§4.

| Method | Description | Status |
|---|---|---|
| `daemon.handshake` | Mandatory connection handshake; every other method is refused until it succeeds | `TESTED` (`internal/ipc/server.go`); the client handshakes lazily (§3.1) |
| `tools.list` | Lists installed capabilities plus read-only detected external host tools; an optional `projectRoot` adds that workspace's project-scope installs, each row carrying its `scope` | Resolves (`cmd/litespm/main.go:3675`); without a root it is user scope only |
| `catalog.search` | Queries the local catalog index with filters and limits | Resolves (`:3749`); empty until `catalog sync` succeeds |
| `catalog.get_item` | Retrieves full listing metadata and version history | Resolves (`:3809`) |
| `resolver.prepare_plan` | Pure dependency resolution producing an `InstallPlan`, persisted with `planHash`; `scope=project` requires `projectRoot`, which is sealed into `request.workspaceId`/`request.projectRoot` and so into the plan hash | Resolves (`:3828`) |
| `install.execute` | Submits approval and begins transactional execution | Resolves **for skill, MCP and pinned-source plugin listings** (`main.go` routes `kind=skill` through the skills ledger, `kind=mcp` through host-config registration and `kind=plugin` through the pinned-tree fetcher plus the same ledger/registration, all behind the plan + approval gate in `install_authz.go`); a plugin with no fetchable pinned source returns `LPSM-ARTIFACT-UNAVAILABLE`, and an unacknowledged partial plugin install returns `LPSM-INSTALL-PARTIAL` before any write |
| `install.remove` | Safe removal and unreferenced CAS pruning | Resolves (`:4169`) |
| `skills.list` | Returns progressive-disclosure skill index for installed trees; optional `projectRoot` as above | Resolves (`:4195`) |
| `skills.load_body` | Retrieves progressive `SKILL.md` body on demand; optional `projectRoot`; user scope wins a name collision | Resolves (`:4253`) |
| `skills.read_resource` | Reads bounded skill supporting resource; optional `projectRoot` | Resolves (`:4291`) |
| `capabilities.search` | Searches capability/tool names across providers | Resolves (`:4338`) — over the tools discovered on this machine |
| `capabilities.describe` | Inspects capability schema, effects, and status | Resolves (`:4384`) — real input schema, fingerprint and provider command |
| `provider.probe` | Reports the supervisor's real view of one provider | Resolves (`:4418`); nothing tracks a provider in practice (no non-test provider rows) |
| `provider.invoke` | Policy-evaluated tool execution | Resolves (`:4447`) — calls a discovered capability through `internal/discover`; synchronous per §4, and refuses when the tool's schema has drifted since discovery |
| `invocation.get` | Retrieves invocation status | Resolves from the durable registry and receipt chain (`internal/invocation`, `internal/receipts`); an unknown id is `LPSM-INVOCATION-NOT-FOUND` |
| `invocation.cancel` | Cancels an active invocation | Resolves — cooperative cancellation over the same registry; the `ARCH/34` §4 health/restart/fallback halves remain `DESIGNED` |
| `adopt.execute` | Records ownership of an MCP server already in a host config (no host-config write; removal restores the node) | Resolves (`cmd/litespm/main.go:4549`); same path as the Bridge `adopt_capability` tool and `litespm adopt` |
| `host.detect_config` | Probes default agent configuration file path | Resolves (`:4595`) |
| `host.apply_setup` | Injects the Bridge MCP entry with atomic pre-edit backup | Resolves (`:4606`) |
| `doctor.run_checks` | Runs 10 non-mutating system diagnostics | Resolves (`:4666`) |
| `system.status` | Returns daemon version, protocol, PID, and readiness | Resolves (`:4673`) |

Notes:

*   `install.update` has **no handler**; update flows must go through a fresh
    `resolver.prepare_plan` + `install.execute` until one exists.
*   `capabilities.search`, `capabilities.describe` and `provider.invoke` were `-32601` stubs until
    2026-10-06 and now resolve over discovered capability rows. `provider.invoke` is **synchronous**,
    as this contract specifies; `invocation.get` / `invocation.cancel` answered `-32601` until
    2026-10-19 and now read the invocation registry and receipt chain, so an unknown id is a typed
    `LPSM-INVOCATION-NOT-FOUND`. What `ARCH/34` still specifies and the tree does **not** do —
    provider health states/circuit breaker, automatic restart, cross-provider fallback — must not be
    described as working features.
*   Future methods are specified elsewhere and are **not** registered here: `profile.*` and
    `lease.*` in [ARCH/35](35-PROFILES-AND-CAPABILITY-LEASES.md) (`DESIGNED`), the asynchronous
    invocation registry in [ARCH/34](34-RUNTIME-INVOCATION-RECEIPTS.md) (`DESIGNED`), and
    `policy explain` / `audit --ci` in [ARCH/36](36-ENTERPRISE-POLICY-AND-AUDIT.md) (`DESIGNED`).

---

## 4. Bridge MCP Tool Surface (In-Agent Access)

When an agent host boots the LiteSPM Bridge via stdio, the shim advertises **12** bounded tools
(`internal/bridge/shim.go`; list at `tools/list`, dispatch at `DispatchTool`).

```text
┌──────────────────────┬──────────────────────────────────────────────────────────────┐
│ Bridge MCP Tool      │ Operational Signature, Role & Dispatch Status                │
├──────────────────────┼──────────────────────────────────────────────────────────────┤
│ search_catalog       │ (query, kinds?, limit?) -> results        → catalog.search   │
│ get_extension        │ (id, version?) -> listing detail          → catalog.get_item │
│ prepare_install      │ (id, version?) -> plan                    → resolver.prepare_plan │
│ request_install      │ (planId, approvalToken?) -> result        → install.execute  │
│ list_installed       │ (kind?, enabled?) -> installed panel      → tools.list       │
│ search_capabilities  │ (query, limit?) -> summaries               → capabilities.search │
│ describe_capability  │ (capabilityId) -> detail                   → capabilities.describe │
│ load_skill           │ (skillId, version?) -> SKILL.md body       → skills.load_body │
│ read_skill_resource  │ (skillId, path) -> resource content        → skills.read_resource │
│ invoke_capability    │ (capabilityId, arguments) -> tool result   → provider.invoke  │
│ get_invocation       │ (invocationId) -> status                   → invocation.get   │
│ cancel_invocation    │ (invocationId) -> bool                     → invocation.cancel │
└──────────────────────┴──────────────────────────────────────────────────────────────┘
```

Dispatch status (per [STATUS.md](../STATUS.md) §1/§4):

*   **Resolve:** `search_catalog` (`shim.go:379`), `get_extension` (`:400`), `prepare_install`
    (`:420`), `list_installed` (`:455`), `load_skill` (`:512`), `read_skill_resource` (`:542`).
    `list_installed`, `load_skill` and `read_skill_resource` also forward the shim's project root
    (`bridge stdio --workspace <dir>`, else the process working directory) as `projectRoot`, so the
    daemon includes that workspace's project-scope installs alongside the user-scope ones. The root
    is a *selection* key, not an authorization boundary: the IPC peer is already authenticated as the
    same uid, and these three tools only choose which database rows to read — they never read the
    filesystem at the supplied path.
*   **Resolves for all three installable kinds:** `request_install` (`shim.go:440`) forwards to
    `install.execute`, which is gated by `install_authz.go` (a persisted, hash-verified plan plus a
    human approval recorded for that plan's hash). With both present, `kind=skill` installs real
    files through the skills ledger, `kind=mcp` registers the server in each target host's config,
    and `kind=plugin` fetches the plan's pinned commit and installs the plugin's portable
    components (servers registered, skills copied). A plugin with no fetchable pinned source
    returns `LPSM-ARTIFACT-UNAVAILABLE`; one that declares components with no adapter returns
    `LPSM-INSTALL-PARTIAL` unless the sealed plan carries the `allowPartial` acknowledgement
    (`prepare_install`'s `allowPartial`). **An agent can install skills, MCP servers and
    pinned-source plugins through `/marketplace` today.**
*   **No handler answers `-32601` today:** `get_invocation` (`invocation.get`) and
    `cancel_invocation` (`invocation.cancel`) forward to the daemon and read the registry `ARCH/34`
    §2 specifies; an unknown id is a typed `LPSM-INVOCATION-NOT-FOUND`. The §4 health states, §3
    restart and §7 fallback of that document remain unimplemented, and are not claimed.
*   **Standalone (no daemon) mode:** every tool fails closed with an explicit error rather than
    fabricating results (`internal/bridge/shim.go:707-716`).

Two behavioural rules survive any status change:

*   **Progressive Disclosure:** tools return minimal structured tokens; skill bodies and capability
    schemas load only on request.
*   **Fail-Closed Invocations:** `invoke_capability` → `provider.invoke` → `discover.Invoke`
    evaluates the policy engine before the server is spawned and again against the freshly probed
    fingerprint before the tool is called, and re-computes the tool's schema fingerprint first: a
    schema that changed since discovery is refused outright ("re-run discovery before invoking
    it"), never called (`internal/discover/discover.go:358-373`). The grant-based invalidation half
    of [ARCH/05 §5](05-SECURITY.md#5-capability-schema-drift-defense) is reached too: gate 2
    re-evaluates the grant against the fingerprint the server serves right now
    (`internal/discover/discover.go:371-373` → `internal/policy/engine.go:494-560`), and grant rows
    are written in production by `litespm grant` (`cmd/litespm/grant.go:87`). What still has no
    production writer is the `audit_events` row that would record the resulting denial.

---

## 5. Standardized Machine Error Envelope

Errors surfaced by the CLI, and the payloads Bridge MCP tools place in their error results, use the
`domain.LPSMError` envelope (`internal/domain/errors.go:37-49`), which matches
`schemas/errors.schema.json`:

```json
{
  "code": "LPSM-PROVIDER-SCHEMA-DRIFT",
  "message": "Downstream provider tool schema changed since approval was granted.",
  "category": "LPSM-PROVIDER",
  "retryable": false,
  "correlationId": "corr_01J9XA12B3C4D5E6F7G8",
  "causeCode": "SCHEMA_FINGERPRINT_MISMATCH",
  "details": {
    "providerId": "prov_postgres_1",
    "capabilityId": "inst-1/db/query",
    "previousFingerprint": "sha256:112233...",
    "currentFingerprint": "sha256:445566..."
  }
}
```

*   `code`, `message`, `category`, `retryable` are always present; `correlationId` and `causeCode`
    are optional (`omitempty`) and are rarely populated today — the example above is illustrative
    of the envelope, not a captured response.
*   Over IPC the transport error is `ipc.RPCError{code, message, data}`
    (`internal/ipc/protocol.go:45-50`); reserved codes include `-32601` (method not found),
    `-32001` unauthorized, `-32002` plan stale, `-32003` schema drift, `-32004` rate limited.
    Bridge tools re-serialize `LPSMError` into the MCP error result
    (`internal/bridge/shim.go:718-733`).
*   CLI process exit codes are `0` (success), `1` (failure), `2` (usage error, e.g.
    `cmd/litespm/main.go:818`), plus the per-category `doctor` codes `10/20/30/40/50/60/70`
    (`cmd/litespm/main.go:925-982`) — owned by [ARCH/20](20-ERRORS-AUDIT-DOCTOR.md).
