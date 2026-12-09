<div align="center">
<img src="web/public/logo.svg" alt="LiteSPM" width="80">

# LiteSPM

**One package manager. Every AI agent.**

Discover, preview, install, and manage MCP servers, agent skills, and plugins across 50+ AI coding agents — with diff previews, CAS backups, and byte-exact rollback.

[![npm version](https://img.shields.io/npm/v/litespm.svg)](https://www.npmjs.com/package/litespm) [![CI](https://github.com/sarv-projects/LiteSPM/actions/workflows/ci.yml/badge.svg)](https://github.com/sarv-projects/LiteSPM/actions/workflows/ci.yml) [![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

[Marketplace](https://litespm-web.sarveshbh-2022.workers.dev/marketplace) · [Quickstart](https://litespm-web.sarveshbh-2022.workers.dev/docs/getting-started) · [Supported Agents](https://litespm-web.sarveshbh-2022.workers.dev/agents) · [Releases](https://github.com/sarv-projects/LiteSPM/releases)

</div>

## Why LiteSPM?

Claude Code, Codex, Cursor, OpenCode, Gemini CLI, and VS Code each store MCP and skill configurations in different paths and formats (JSON, JSONC, TOML). LiteSPM gives you one local-first workflow across all of them.

| Principle | What it means |
|---|---|
| **Cross-agent** | Detects installed agents and edits JSON, JSONC, and TOML configs surgically without stripping comments. |
| **Reviewable** | Preview the exact installation plan and config diff with `--dry-run` before touching disk. |
| **Reversible** | Stages content-addressed (SHA-256) backups before every write; `litespm install remove` reconciles managed entries and `litespm restore` rolls back cleanly. |
| **Local-first** | Runs on your machine with no LiteSPM account required. |

![LiteSPM workflow: discover, choose agents, preview, apply, remove](docs/assets/litespm-workflow.gif)

## Quickstart

Install the native binary (no Node.js required) or via npm:

```sh
# macOS / Linux
curl -fsSL https://litespm-web.sarveshbh-2022.workers.dev/install.sh | sh

# Windows (PowerShell)
irm https://litespm-web.sarveshbh-2022.workers.dev/install.ps1 | iex

# npm (requires Node.js 22.22.2+)
npm install -g litespm
```

Launch the interactive setup wizard:

```sh
litespm
```

### Example: Install an MCP server across multiple agents

```sh
# Search installable packages
litespm search github --installable

# Preview the exact config changes before writing
litespm install mcp:builtin:mcp-registry:io.github.github-github-mcp-server \
  --agent claude-code \
  --agent codex \
  --dry-run

# Apply, inspect, or remove cleanly
litespm install mcp:builtin:mcp-registry:io.github.github-github-mcp-server --agent claude-code --agent codex
litespm list
litespm install remove <install-id>
```

Or manage skills directly:

```sh
litespm skills find pdf
litespm skills add anthropics/skills --skill pdf
litespm skills list
```

## Capabilities

| Capability | What LiteSPM handles |
|---|---|
| **MCP servers** | Registers stdio and Streamable HTTP/SSE servers across **52 MCP host adapters** (47 remote-capable), preserving TOML tables and JSONC comments. |
| **Agent skills** | Discovers, installs, updates, adopts, and removes `SKILL.md` packages across **81 skill targets**. |
| **Plugins** | Installs portable MCP and skill components from pinned sources with explicit consent for partial installs. |
| **Lockfiles & SBOMs** | Deterministic `litespm.lock` verification (`litespm lock --verify`) and CycloneDX / SPDX SBOM export (`litespm lock --sbom cyclonedx-json`). |
| **Diagnostics & Audit** | `litespm doctor` health checks and `litespm audit --sarif` supply-chain reporting. |

Run `litespm host list` to inspect all supported hosts on your installed version, or browse the [agent directory](https://litespm-web.sarveshbh-2022.workers.dev/agents).

## Security & Privacy

- **Human approval gate**: Agent-originated installs and host-config mutations over the local MCP bridge require a persisted, hash-verified plan approved by a human terminal session (`litespm approve <plan-id>`).
- **OS-keyring secret vault**: Credentials are encrypted with AES-256-GCM (keyed via macOS Keychain, Windows DPAPI, or Linux Secret Service) and injected into child environments only as allow-listed references—never written in plaintext to agent configs.
- **SSRF & archive hardening**: Outbound fetches use checked-IP dialing (`internal/egress`); archive extraction enforces size, file-count, compression-ratio, zip-slip, and symlink guards.
- **Signed releases**: CLI binaries and self-updates verify SHA-256 checksums and keyless Sigstore bundles pinned to the release workflow.
- **No product telemetry**: The CLI sends no usage analytics. See [SECURITY.md](SECURITY.md) for the full threat model and vulnerability reporting via [Security Advisories](https://github.com/sarv-projects/LiteSPM/security/advisories/new).

## Build & Contribute

```sh
git clone https://github.com/sarv-projects/LiteSPM.git
cd LiteSPM

# Build and test Go CLI (requires Go version in go.mod)
go build -o litespm ./cmd/litespm
go test ./...

# Build web frontend
cd web
npm ci
npm run build
```

See [CONTRIBUTING.md](CONTRIBUTING.md), [RELEASE-NOTES.md](docs/RELEASE-NOTES.md), [CHANGELOG.md](CHANGELOG.md), [ARCH/](ARCH/), and [SECURITY.md](SECURITY.md).

Licensed under [Apache-2.0](LICENSE). Third-party listings and packages remain subject to their respective licenses.
