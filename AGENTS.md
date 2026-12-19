# Supported AI Agents & Integration Guide

**LiteSPM** — *the package manager for AI agents*. It connects once to your AI agent host, enabling you to discover, install, update, and monitor MCP servers, skills, and plugins through a single unified interface.

> **State.** An install completes for **skills, MCP servers and plugins** — plan, human approval,
> then the skills ledger, a host-config registration, or (for a plugin) its pinned tree fetched at
> that commit with both of its **portable** components installed: the MCP servers its manifest
> declares are registered in each target host, and its skills are copied into that host's skills
> tree through the same ledger a standalone skill uses. A plugin whose only portable component is a
> skill therefore installs; its host-specific extras (commands, hooks, subagents, LSP servers) are
> never installed, and a plugin whose manifest declares one is **refused before any write** with
> `LPSM-INSTALL-PARTIAL` naming the classes, unless the person asks for the part with
> `--allow-partial` (or `allowPartial` on `prepare_install`) — that acknowledgement is sealed into
> the plan, so the approval covers it, and the result then says `PARTIAL` and says why it was
> allowed. A plugin row that publishes no
> fetchable source — only a local directory, or an unpinned ref — is refused with that reason rather
> than half-installed; 390 of the 638 published plugin rows publish a pinned git tree, and the site
> says the same thing about the other 248. The catalog release tree is published and the live origin
> serves it. [STATUS.md](STATUS.md) is the single source of truth for what each subsystem actually
> does; this guide states the wiring, not the aspiration.

## 0. The skills CLI (a first-class surface, not a bridge detail)

`litespm skills` is a complete skills manager in its own right, and the table below is the whole of it.
Anything an agent host does through the bridge is a second path to the same ledger — never a second
implementation.

| Command | What it does |
|---|---|
| `skills add <source>` | Plan, approve and copy skills into each target host's own skills tree. `--skill '*'`, `--agent '*'` and `--all` select in bulk; `--full-depth` escapes the discovery bounds; `--force` overwrites with a printed `overwrites: <path>`, a pre-image digest and a byte-exact backup |
| `skills use <source>[@<skill>]` | Prints the skill's prompt to stdout and **installs nothing** — `litespm skills use <src> \| claude`. `--agent` is not wired and refuses with that reason: LiteSPM configures hosts, it does not launch them |
| `skills find [<query>] [--owner <org>]` | Searches the local catalog index for skills |
| `skills list` / `ls` | The ledger, filterable by `-g` and `-a <id>` |
| `skills update [<name>...]` | Re-copies from each row's recorded source; no arguments updates everything. `-g`/`-p` scope, `-y` skips the scope prompt |
| `skills remove` / `rm` | Ledger-scoped removal by name, by exact source, or `--all`; only directories the ledger names are ever deleted |
| `skills adopt <name>` | Takes ownership of a skill that is **already** in an agent's skills tree — the one the agent's own package manager installed. It is **not** reinstalled, **not** rewritten, and **not** removed from the agent's package manager: only the ledger changes, so `skills list` shows it and `skills remove` can take it out. The tree is inventoried as it stands, so a file added afterwards still blocks a removal without `--force`. An adopted skill has no recorded source, so `skills update` refuses it rather than guessing one |
| `litespm init [name]` | Scaffolds a `SKILL.md` that parses under the real loader |

**Sources:** `owner/repo`, an `https` or `ssh`/`git@` git URL, a local directory, a GitHub/GitLab
browse URL, or a direct download (a bare `SKILL.md` or a `.zip`/`.tar`/`.tar.gz` — the format is sniffed
from the bytes, the extension is not required). `http://`, `file:` and `ftp://` are refused. A skill
marked `metadata.internal: true` is hidden and refused unless `INSTALL_INTERNAL_SKILLS=1`.

```text
┌─────────────────┐       ┌─────────────────┐       ┌─────────────────┐
│      Cline      │       │    Pi Agent     │       │   Grok Build    │
│(VS Code Plugin) │       │(Terminal Agent) │       │ (xAI Dev Tool)  │
└────────┬────────┘       └────────┬────────┘       └────────┬────────┘
         │                         │                         │
         └─────────────────────────┼─────────────────────────┘
                                   │ Stdio MCP Bridge
                                   ▼
                      ┌─────────────────────────┐
                      │   LiteSPM Local Core    │
                      │  (Daemon & CAS Store)   │
                      └─────────────────────────┘
```

---

## 1. Supported Agent Directory

| Agent Host | Environment | Configuration Format | Default Config Path |
|---|---|---|---|
| **Cline** | VS Code Extension (plus the Cline CLI / JetBrains clients) | JSON (`cline_mcp_settings.json`) | **Current default (written):** `~/.cline/data/settings/cline_mcp_settings.json`, relocated by `CLINE_MCP_SETTINGS_PATH`, `CLINE_DATA_DIR` or `CLINE_DIR`. **Legacy (read-only fallback, probed last):** the VS Code `globalStorage` path — Windows `%APPDATA%\Code\User\globalStorage\saoudrizwan.claude-dev\settings\`, macOS `~/Library/Application Support/Code/User/globalStorage/…`, Linux `~/.config/Code/User/globalStorage/…` (plus `Code - Insiders`); current Cline reads it only in a one-shot migration (`internal/host/cline.go`) |
| **Pi Agent** | Terminal Coding Agent (`pi`) | JSON (`mcp.json`) + TS Extension | `~/.pi/agent/mcp.json` (Windows `%USERPROFILE%\.pi\agent\mcp.json`), relocated by `PI_CODING_AGENT_DIR`; written under `mcpServers`, the only container Pi reads. Project `.pi/mcp.json` **is** scanned and written (`internal/host/piagent.go`), and the former `~/.pi/config.json` / `~/.pi/mcp.json` fallbacks were **removed** — no Pi release reads them (`internal/host/piagent.go`) |
| **Grok Build** | Terminal / IDE (`grok`) [id: `grok-build`] | TOML (`config.toml`) | `$GROK_HOME/config.toml` (default `~/.grok/config.toml`; Windows `%USERPROFILE%\.grok\config.toml`). Project `.grok/config.toml` **is** scanned and written (`internal/host/grokbuild.go`); `%APPDATA%\Grok\config.toml` was **removed** as a fallback (`internal/host/grokbuild.go`) |
| **Claude Code** | Terminal CLI (`claude`) | JSON (`~/.claude.json`) | Unix: `~/.claude.json`<br>Windows: `%USERPROFILE%\.claude.json`<br>Project: `.mcp.json` in project root (local scope entry in `~/.claude.json`)<br>`CLAUDE_CONFIG_DIR` relocates `.claude.json` and is honored by LiteSPM (`internal/host/claudecode.go`) |
| **OpenAI Codex** | Terminal CLI (`codex`) | TOML (`config.toml`) | `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`; Windows `%USERPROFILE%\.codex\config.toml`) — the adapter **does** honour `$CODEX_HOME`. Project `.codex/config.toml` **is** scanned and written (`internal/host/codex.go`); `%APPDATA%\Codex\config.toml` was **removed** as a fallback (`internal/host/codex.go`) |
| **OpenCode** | Open-source CLI (`opencode`) | JSON (`opencode.jsonc` preferred, else `opencode.json`) | `OPENCODE_CONFIG` selects an explicit file; otherwise `$OPENCODE_CONFIG_DIR/{opencode.jsonc,opencode.json}` when set, else `$XDG_CONFIG_HOME/opencode/` (default `~/.config/opencode/`), `.jsonc` first — on every OS, because OpenCode resolves the directory through xdg-basedir. `%APPDATA%\OpenCode\opencode.json` is **not** read by any release and is no longer probed. **Two** layouts are handled: LiteSPM writes the documented v2 container `mcp.servers`, and it also reads the v1 flat `mcp.<name>` so nothing already configured is lost (`internal/host/opencode.go`) |

> The six hosts above have hand-written adapters. Every other host is covered by the same data-driven registry, generated from each agent's documented configuration format: **52 host adapters in all** (6 hand-written + 46 data-driven bridge targets) and **81 skill targets** in the current tree (`litespm host list`, checked 2026-11-10). Adding a host is a registry entry, not a new code path — see [ARCH/30](ARCH/30-DATA-DRIVEN-BRIDGE-TARGETS.md).

> **Remote (URL) entries.** A host can receive a remote MCP entry only when its vendor's own
> documentation publishes the entry object. `TestRemoteCapabilityMatrixCounts`
> (`internal/host/targets_data_test.go`) pins it: **47 of the 52** hosts are remote-capable; the other
> five — `claude-desktop`, `codestudio`, `iflow-cli`, `mux` and `zcode` — are refused with
> `LPSM-HOST-REMOTE-UNSUPPORTED` rather than written in a shape the host would ignore. A remote install is refused for a host whose vendor publishes no entry object —
> and for a host that cannot express the requested transport, an explicit `--host` target fails
> **by name** rather than being filtered out of the plan.

---

## 2. Setup Workflow

### Step 1: Install LiteSPM Globally
Install via npm or download the pre-compiled binary:
```bash
npm install -g litespm
```

### Step 2: Run the Interactive Setup and Manager
```bash
litespm
```
The wizard (`cmd/litespm/wizard.go`) is the non-developer surface for setup **and** management; every
action it offers delegates to the same shared implementation the CLI uses.

1.  **Machine check first.** Before anything is offered, the wizard reads each adapter's `VerifySetup`
    (read-only) and lists the hosts that already carry the LiteSPM bridge. A machine with one
    configured host does **not** re-apply setup: a second bare `litespm` prints `LiteSPM is already
    set up for: … / Nothing was changed.` and goes straight to the "What next" menu. Setup runs only
    when no bridge verifies, or when `[5] Set up or repair an agent connection` is chosen.
2.  **Agent menu, derived from the registry.** The rows come from `host.ListAdapters()` — currently
    52 hosts — so the menu cannot drift from the adapters. Agents whose config file is already on
    disk are shown first; `[a]` prints the full list; a number, host id or display name is accepted.
    No row names a file the adapter itself did not resolve.
3.  **Honest config-target wording.** An existing file prints `Found your existing configuration
    file: <path> / LiteSPM will add one entry to this file … a backup copy is saved first.` A missing
    file prints `No configuration file exists yet for <name>. LiteSPM will create: <path>`. (This is
    what `litespm host detect` means too: its `missing` **status** means "not registered", not "the
    file is absent".)
4.  **Fallback options.** If detection cannot produce a path — or the user answers `n` — the wizard
    offers *Type the full path yourself*, *Print a copy-paste snippet*, *Look again*, and *Cancel*.
    A typed path is honoured: `host.PlanSetupAt` plans the merge against exactly that path, and an
    adapter that cannot write there is refused with the file it would use instead, with nothing
    written. The invariant is *the path written is the path the user agreed to, or nothing is
    written* — never a silent redirect to the detected default.
5.  **The change is shown before it is made.** The wizard prints the changed lines (trimmed to the
    touched region, capped with an honest "… and N more changed line(s)") and asks `Write this
    change? [Y/n]`. Only after a yes does it back the file up into `DATA_ROOT/backups/` and apply
    the adapter's surgical merge, which preserves all existing entries and comments and injects a
    **single** version-pinned LiteSPM Bridge entry (`litespm bridge stdio --host <agent-id>`). The
    setup step is an **MCP-entry merge only**: no instruction, skill, or command file is written
    into the host by it.
6.  **The "What next" menu** (reachable after a fresh setup and on every later bare `litespm` run):
    *   `[1] Update the capability catalog` — an explicit, on-demand sync that says what it fetches
        and installs nothing. A failure prints `✗ Could not update
        the catalog: …` and names `litespm catalog sync` (and the `npm install -g litespm` update
        path when the local index is still empty); a failure never prints a success line. The
        setup merge itself performs no HTTP. Separately, the **automatic catalog sync**
        (`cmd/litespm/auto_sync.go`) runs before the wizard: with no cached catalog it downloads one
        in the foreground with progress on stderr, and otherwise it starts a detached
        `catalog sync --auto` at most every 6 h without waiting. `LITESPM_NO_AUTO_SYNC=1` or `CI`
        turns it off, leaving `[1]` as the wizard's only network step.
    *   `[2] Find and install a capability` — searches the local index and installs through the
        **same plan → approval → policy gate** as `litespm install`: `authorizeHumanInstall`, then
        `installSkillFromListing` (skills) or `installMCPFromListing` (MCP servers). There is no	        wizard-only installer; plugin listings go through the same gate (a pinned source installs its
	        MCP servers and skills, and one with no fetchable source is refused with the reason).
    *   `[3] Remove something LiteSPM installed` — lists what the install records and the skills
        ledger hold, shows every destination, and removes through `removeInstalledPackage` (ledger
        reconcile: only what LiteSPM wrote, user-edited nodes kept) or `executeSkillsRemove` for
        ledger-only skills (`skills add`).
    *   `[4] See what is installed` — renders the same `litespm list` inventory (`runListTo`).
    *   `[5] Set up or repair an agent connection` — re-enters the setup sequence above.
    *   `[6] Install skills from GitHub, a URL, or a folder` — launches the interactive skills
        installer (`runInteractiveSkillsAdd`), which discovers skills, previews destinations, and
        asks for approval before copying into the target agent's skills tree.
    *   `[7] Open the browser marketplace` — opens the local/web marketplace (`litespm marketplace`).
    *   `[8] Run diagnostics (doctor)` — runs `litespm doctor` checks.
    *   `[9] Audit catalog & receipts` — runs `litespm audit`.
    *   `[10] Detect & list agent hosts` — runs `litespm host detect` / `litespm host list`.
    *   `[s] Sync catalog & hosts` — runs `litespm sync`.
7.  **Input that ends stops the wizard.** On an interactive terminal the pickers are arrow-key driven (`cmd/litespm/terminal_ui.go`); with piped or redirected input they fall back to the numbered text prompts. Every prompt checks its read error: EOF / Ctrl-D / a closed
    pipe prints one guidance line (`No more input could be read … Re-run litespm in a terminal to
    continue.`) and exits cleanly with nothing further changed — never the old "Invalid option."
    busy loop.

---

## 3. The In-Agent `/marketplace` Experience

Once configured, simply launch your agent and type:
```text
/marketplace
```

### UX Architecture: Portable Contract vs. Rich Host UI
*   **Portable Text / MCP Contract:** For terminal CLI agents (`claude`, `codex`, `grok`, `opencode`), `/marketplace` exposes 13 Bridge tools. Those that resolve against the daemon today: `search_catalog`, `get_extension`, `prepare_install`, `list_installed`, `load_skill`, `read_skill_resource`, `search_capabilities`, `describe_capability`, `invoke_capability`, `adopt_capability`. `request_install` reaches `install.execute`, which — behind the plan + human-approval gate in `cmd/litespm/install_authz.go` — **completes for skill listings** (real skill files through the skills ledger), **for MCP-server listings** (the server is registered in each target host's config) and **for plugin listings whose publisher ships a pinned git tree** (the tree is fetched at that commit, its manifest read, its declared servers registered and its skills copied into each target host's skills tree); a plugin with no fetchable source fails closed with the reason it cannot be installed. `get_invocation` and `cancel_invocation` answer from the invocation registry (`ARCH/34`): an id that was never issued is a typed `LPSM-INVOCATION-NOT-FOUND`, not a `-32601` stub. The bridge advertises MCP prompt capabilities (`prompts/list` and `prompts/get`) for every host. A host only gets a slash command when it registers MCP prompts as commands: OpenCode v2.2.5 lists it as `/litespm:marketplace` (server name + prompt name; type it, press Enter to accept the completion, then Enter again to run it). Qwen Code 0.14.4 does **not** register MCP prompts as slash commands — `/marketplace` is an unknown command there — so use `/mcp` to see the `litespm` server and its 13 tools, or paste the marketplace prompt as a normal message. The bridge starts the daemon on a cold machine and retries a handshake that hits a dead socket, so the tool path does not need a separately started daemon.
*   **What `/marketplace` renders:** MCP has no portable "open a window" call, so the bridge itself only returns text: `prompts/get` returns a text prompt and `list_installed` returns the text layout below. **Separately, setup writes a per-agent in-agent command** (`internal/host/marketplace_command.go`, `CommandRegistrar`), written on `litespm setup --agent <id>`, `host setup <id>`, the wizard and the daemon's `host.apply_setup`, and removed by `litespm host remove`. Each file carries the ownership marker `litespm-marketplace-command`; a file at the same path that LiteSPM did not write is skipped, never overwritten or deleted. The renderers (embedded in `internal/host/marketplace_assets/`) call `litespm marketplace rows --json` (`cmd/litespm/marketplace_rows.go`; flags `--query`, `--host`, `--kind mcp|skill|plugin|installed`, `--limit`, `--installable`; schema `litespm.marketplace.rows/v1`), which reads the **locally synced catalog** merged with the ledger — not the website. Two kinds exist:
    *   **Popup (real UI inside the agent, `Verified: true`):** Pi Agent `/marketplace` (extension overlay); OpenCode `/litespm-marketplace` (TUI plugin dialog); Claude Code `/litespm-marketplace` (mod pane, installed as a local plugin and registered in `settings.json`); GitHub Copilot CLI (extension, `session.ui.select`). **Unverified:** Amp (plugin, command palette `LiteSPM: Marketplace`) — written against the docs, never run.
    *   **Prompt command / skill (text that makes the agent call the bridge tools):** Gemini CLI `/litespm-marketplace` (`Verified: true`); **unverified:** Qwen Code, Kiro CLI, Cursor, Augment, Roo, Factory Droid, Kilo (`/litespm-marketplace`), Cline (workflow), and skills for Grok Build (`/litespm-marketplace`), Codex (`$litespm-marketplace`) and Crush (`Ctrl+P`, `user:litespm-marketplace`).
    *   "Verified" is the flag in the source: `false` means the renderer was written against the vendor's documentation but **not yet run against a real install**; `true` means it was. A host with no entry in that registry has no command and still has the 13 bridge tools and the MCP `marketplace` prompt. The portable fallback for any host remains the browser view, `litespm marketplace`.
*   **The portable window is the browser marketplace:** `litespm marketplace` (alias `market`, or `[7]` in the wizard) opens `/marketplace`, a real page with four tabs — Skills, Plugins, MCP Servers and Installed — live search over the catalog, and a copyable `litespm install <id>` on every row. The Installed tab reads the local ledger only when the page is served from this machine (`/api/litespm/installed` → `litespm list --json`); the deployed site says so instead of showing a false empty list.
*   **Text layout (the four tabs, in text):**

```text
┌────────────────────────────────────────────────────────────────────────┐
│                          LiteSPM Capabilities                          │
├──────────────┬──────────────┬──────────────┬───────────────────────────┤
│ [MCP SERVERS]│[AGENT SKILLS]│  [PLUGINS]   │     [INSTALLED (n)] ●     │
└──────────────┴──────────────┴──────────────┴───────────────────────────┘
```

`n` is a placeholder: the renderer prints the live item count,
`fmt.Sprintf("…[INSTALLED (%d)]…", len(items))` (`internal/bridge/shim.go` `FormatInstalledPanel`), so the header
reads `[INSTALLED (0)]` on an empty install and grows with the ledger plus detected externals.

### Tab 1: MCP Servers
*   Full search bar filtering by name, category, or transport (`stdio` / `Streamable HTTP`).
*   Displays verified badges and upstream GitHub links. No star, download or install counts are shown: no upstream source exposes them, so the catalog publishes none rather than an estimate.
*   One-click install button that prepares an `InstallPlan`. **Execution completes for skills** (installs files through the skills ledger), **for MCP servers** (registers the server in each target host's config) and **for plugins with a pinned source** (fetches that commit, registers the servers its manifest declares and copies its skills into each target host), all behind the plan + human-approval gate; a plugin with no fetchable source is refused with its reason, and a plugin whose manifest declares extras this build cannot install is refused with `LPSM-INSTALL-PARTIAL` until that partial install is acknowledged ([STATUS.md](STATUS.md) §3).

### Tab 2: Agent Skills
*   Search portable `SKILL.md` workflows from `agentskills.io`.
*   Preview instructions, tools used, and triggers.

### Tab 3: Plugins
*   Curated multi-component toolkits and extensions for complex workflows.

### Tab 4: Installed & Detected External Capabilities
The **Installed** view lists ledger-backed installs plus read-only components detected in the host's
own config file. It does **not** assert runtime health:

1.  **No health light is fabricated.** LiteSPM does not health-check installed capabilities, so a
    capability whose status was not observed renders as `— Unknown`. The `● Ready` / `🟡 Needs Auth`
    / `○ Stopped` lights exist in the renderer but are only shown for a status the daemon can
    actually observe (`internal/bridge/shim.go` `FormatInstalledPanel`).
2.  **Project-scope installs are visible in their own project.** The Bridge treats the directory the
    agent host starts it in as the project it belongs to (`bridge stdio --workspace <dir>` overrides
    it), and the daemon includes that workspace's project-scope installs alongside the user-scope
    ones, each row labelled with its scope. A project install is created with
    `litespm install <id> --workspace <dir>` (which implies `--scope project`); the workspace is
    sealed into the plan the approval binds. Outside that project — or when the bridge has no
    project context — only user-scope installs are listed, which is the pre-2026-10-11 behaviour.
3.  **Detected External Capabilities (Read-Only):**
    *   LiteSPM scans the agent's primary configuration file for **pre-existing native tools**
        (e.g. servers previously added to `cline_mcp_settings.json` or `config.toml`).
    *   Detection is limited to documented on-disk config files known to the adapter.
    *   Pre-existing items are rendered with an `[External / Detected]` badge in **read-only mode**
        (no toggle controls).
    *   **Adoption is implemented, in the panel and on the CLI.** The panel renders an
        `[External / Detected] (adopt with adopt_capability)` label (`internal/bridge/shim.go`
        `FormatInstalledPanel`), and the `adopt_capability` Bridge tool takes ownership of a server
        the user already had. The CLI has the same operation: `litespm adopt <name> --host <id>`
        (`--scope project` with `--workspace` for a project's config) takes an MCP server that is
        already in a host's configuration, and `litespm skills adopt <name>` takes a skill that is
        already in an agent's skills tree. Every one of them records ownership **without writing a
        byte to the host's configuration**, and every one of them is reversible — the removal
        restores the node rather than deleting it, and keeps any edit made since.

---

## 4. Agent-Specific Integration Guides

### 4.1 Cline (VS Code Extension)
*   **How it works:** LiteSPM adds itself to `cline_mcp_settings.json` under `mcpServers.litespm`. The file it writes is the **shared** one every current Cline client reads — `~/.cline/data/settings/cline_mcp_settings.json` (`CLINE_MCP_SETTINGS_PATH`, `CLINE_DATA_DIR` or `CLINE_DIR` relocate it). The VS Code extension's `globalStorage` copy (`%APPDATA%\Code\User\globalStorage\saoudrizwan.claude-dev\settings\`, `~/Library/Application Support/Code/User/globalStorage/…`, `~/.config/Code/User/globalStorage/…`, plus `Code - Insiders`) is **legacy**: current Cline reads it only in a one-shot migration, so LiteSPM probes it last and only for a client too old to have migrated (`internal/host/cline.go`). There is no separate, unmanaged CLI file.
*   **Accessing in Cline:**
    1.  Open VS Code and launch the Cline panel.
    2.  Click the MCP icon or type `/marketplace` in the prompt.
    3.  Browse available tools or view existing tools. Cline displays the green status dot in its MCP settings view.

### 4.2 Pi Agent (`pi-coding-agent`)
*   **How it works:** Minimalist terminal agent by Mario Zechner. LiteSPM registers under the `mcpServers` key — the only container Pi reads — in `<agent-dir>/mcp.json`, where the agent directory is `~/.pi/agent` (`%USERPROFILE%\.pi\agent` on Windows) unless `PI_CODING_AGENT_DIR` overrides it, and creates `<agent-dir>/extensions/litespm.ts`. A project-scope install writes `<project>/.pi/mcp.json` under the same `mcpServers` key; Pi replaces a user entry with a same-named project entry. There is no legacy-fallback file: `~/.pi/config.json` and `~/.pi/mcp.json` appear in no Pi documentation or source, and probing them used to write the bridge into a file Pi never reads (`internal/host/piagent.go`).
*   **Accessing in Pi:**
    1.  Launch `pi` in terminal.
    2.  Type `/marketplace search <term>` or run `/marketplace` to trigger the interactive capability selector.
    3.  Pi uses its minimal token footprint to query LiteSPM only on demand.

### 4.3 Grok Build
*   **How it works:** Host id is `grok-build`. LiteSPM injects the stdio bridge under `[mcp_servers.litespm]` in `$GROK_HOME/config.toml` (default `~/.grok/config.toml`; on native Windows `%USERPROFILE%\.grok\config.toml`). `%APPDATA%\Grok\config.toml` appears in no xAI documentation and was **removed** as a fallback; the host-documented project file `.grok/config.toml` **is** written (`internal/host/grokbuild.go`, `ARCH/16` §3).
*   **Accessing in Grok Build:**
    1.  Launch `grok` in terminal.
    2.  Type `/marketplace` to open the capability browser.
    3.  Grok detects the companion command hook and loads selected tools directly into its execution loop.

### 4.4 OpenAI Codex
*   **How it works:** LiteSPM injects the stdio bridge into `$CODEX_HOME/config.toml` (default `~/.codex/config.toml`; native Windows `%USERPROFILE%\.codex\config.toml`) under `[mcp_servers.litespm]`. The adapter **does** honour `$CODEX_HOME`, and the `%APPDATA%\Codex\config.toml` fallback was **removed** — it appears in no OpenAI documentation (the documented Windows system path is the administrator-owned `%ProgramData%\OpenAI\Codex\config.toml`, which LiteSPM does not write). The host-documented project file `.codex/config.toml` **is** written (`internal/host/codex.go`, `ARCH/16` §3.5).
*   **Accessing in Codex:** Launch `codex` and type `/marketplace` or use the registered companion skill.

### 4.5 OpenCode
*   **How it works:** LiteSPM writes into `$OPENCODE_CONFIG_DIR/opencode.jsonc` (preferred) or `opencode.json`, falling back to `$XDG_CONFIG_HOME/opencode/` — default `~/.config/opencode/` on Unix and `%USERPROFILE%\.config\opencode\` on Windows — because OpenCode resolves its config directory through xdg-basedir on every OS. `%APPDATA%\OpenCode\opencode.json` is read by no OpenCode release and is not probed. Project scope is `opencode.json` / `opencode.jsonc` at the project root (the `.opencode/` subdirectory form is the next candidate in the same upward walk from the working directory), and a `--scope project` install writes `<root>/opencode.json` (`internal/host/opencode.go`, `ARCH/16` §3.6).
*   **Layout:** OpenCode v2 documents servers at `mcp.servers.<name>` (`https://opencode.ai/v2/docs/mcp-servers`, "Config"), so LiteSPM writes that container; the flat `mcp.<name>` shape earlier releases wrote is the v1 layout the runtime still loads. Both shapes are still *read* — verify, pre-existing-tool detection, listing, collision detection and removal all span them — so nothing already configured is lost, and setup migrates LiteSPM's own flat bridge member into the documented container.
*   **Local entry shape:** OpenCode local MCP entries require `"type": "local"` and a combined string array `"command"`:
    ```json
    {"mcp":{"servers":{"litespm":{"type":"local","command":["litespm","bridge","stdio","--host","opencode"]}}}}
    ```
*   **Accessing in OpenCode:** `litespm setup --agent opencode` writes a TUI plugin (`<config dir>/plugins/litespm-marketplace/tui.js`) that registers `/litespm-marketplace` and opens a selectable dialog. LiteSPM's MCP prompt is also namespaced by the server, so OpenCode v2 lists it as `/litespm:marketplace`; type it, press Enter to accept the completion and Enter again to run it. The prompt expands to the marketplace instructions and calls the 13 bridge tools.

### 4.6 Claude Code
*   **How it works:** User-scope servers live under the top-level `mcpServers` object in `~/.claude.json` (Windows `%USERPROFILE%\.claude.json`). Project scope is `.mcp.json` in the project root; local scope is a per-project entry inside `~/.claude.json`. When set, `CLAUDE_CONFIG_DIR` relocates `.claude.json` and LiteSPM follows it (`internal/host/claudecode.go`).
*   **Accessing in Claude Code:** `litespm setup --agent claude-code` installs a local plugin under `$CLAUDE_CONFIG_DIR` (default `~/.claude`) named `litespm-marketplace` and registers it in `settings.json`; it provides `/litespm-marketplace`, a pane that renders `litespm marketplace rows --json`. Restart Claude Code after setup. `litespm host remove` deletes the plugin files LiteSPM wrote.

### 4.7 Qwen Code (`qwen-code`)
*   **How it works:** Host id is `qwen-code`. LiteSPM injects the stdio bridge under `mcpServers.litespm` in `~/.qwen/settings.json` (Windows `%USERPROFILE%\.qwen\settings.json`). When `QWEN_HOME` is set, LiteSPM follows it (`$QWEN_HOME/settings.json`). Project scope is `.qwen/settings.json` in the project root (`internal/host/targets_data.go`).
*   **Accessing in Qwen Code:**
    1.  After running `litespm setup` or `litespm host setup qwen-code`, restart the Qwen CLI.
    2.  Run `/mcp` to confirm the `litespm` server is connected and lists its 13 tools. Qwen Code 0.14.4 does **not** turn MCP prompts into slash commands: `/marketplace` returns `Unknown command`. Setup now writes a Qwen custom command file (`<qwen config dir>/commands/litespm-marketplace.md`) so `/litespm-marketplace` exists — **unverified** against a running Qwen Code (`Verified: false` in `internal/host/marketplace_command.go`). Otherwise use the tools conversationally (for example, ask it to search the LiteSPM catalog). The bridge's `prompts/get name=marketplace` returns that text.

