"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check, Copy, Pause, Play, RotateCcw, ShieldCheck, Terminal } from "lucide-react";

export type ScenarioId = "mcp" | "skills" | "undo";
export type HeroHostId = "claude-code" | "cursor" | "codex" | "gemini-cli";

export interface HeroHostSpec {
  id: HeroHostId;
  name: string;
  configPath: string;
  format: "JSON" | "TOML";
  hash: string;
}

export interface HeroPresetSpec {
  key: string;
  label: string;
  packageId: string;
  linkKey: string;
  name: string;
  kind: "MCP" | "SKILL";
  publisher: string;
  repo: string;
  repoStars: string;
  provenanceNote: string;
  scenario: ScenarioId;
  installCmd: (host: HeroHostSpec) => string;
  configSnippet: (host: HeroHostSpec) => string;
  verifySummary: string;
}

export const HERO_PRESETS: Record<string, HeroPresetSpec> = {
  context7: {
    key: "context7",
    label: "Docs & Libraries",
    packageId: "mcp:builtin:mcp-registry:io.github.upstash-context7",
    linkKey: "mcp:builtin:mcp-registry:io.github.upstash-context7",
    name: "Context7",
    kind: "MCP",
    publisher: "upstash",
    repo: "upstash/context7",
    repoStars: "66.1k repo stars",
    provenanceNote: "Official registry entry · Streamable HTTP · SHA-256 pre-image backup",
    scenario: "mcp",
    installCmd: (host) => `litespm install context7 --agent ${host.id}`,
    configSnippet: (host) =>
      host.format === "TOML"
        ? `[mcp_servers.context7]\nurl = "https://mcp.context7.com/mcp"`
        : `"mcpServers": {\n  "context7": { "url": "https://mcp.context7.com/mcp" }\n}`,
    verifySummary: "tools/list OK (2 tools)",
  },
  github: {
    key: "github",
    label: "GitHub",
    packageId: "mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
    linkKey: "mcp:builtin:mcp-registry:io.github.github-github-mcp-server",
    name: "GitHub MCP Server",
    kind: "MCP",
    publisher: "github",
    repo: "github/github-mcp-server",
    repoStars: "Official GitHub repo",
    provenanceNote: "Official registry entry · Published launch metadata · Reversible",
    scenario: "mcp",
    installCmd: (host) => `litespm install github --agent ${host.id}`,
    configSnippet: (host) =>
      host.format === "TOML"
        ? `[mcp_servers.github]\ncommand = "npx"\nargs = ["-y", "@modelcontextprotocol/server-github"]`
        : `"mcpServers": {\n  "github": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-github"] }\n}`,
    verifySummary: "litespm doctor OK (github server reachable)",
  },
  pdf: {
    key: "pdf",
    label: "Read PDFs",
    packageId: "skill:anthropics:pdf",
    linkKey: "skill:anthropics:pdf",
    name: "PDF Skill",
    kind: "SKILL",
    publisher: "anthropics",
    repo: "anthropics/skills",
    repoStars: "Official Anthropic repo",
    provenanceNote: "Verified SKILL.md frontmatter · Portable across 81 skill targets",
    scenario: "skills",
    installCmd: (host) => `litespm skills add anthropics/skills --skill pdf --agent ${host.id}`,
    configSnippet: (host) =>
      `# Writes portable SKILL.md into ${host.name}\n~/.agents/skills/pdf/SKILL.md\n# Tracked in local ledger with pre-image receipt`,
    verifySummary: "litespm list OK (pdf skill active & tracked)",
  },
  browser: {
    key: "browser",
    label: "Browser & Web",
    packageId: "mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp",
    linkKey: "mcp:builtin:mcp-registry:io.github.microsoft-playwright-mcp",
    name: "Playwright MCP",
    kind: "MCP",
    publisher: "microsoft",
    repo: "microsoft/playwright-mcp",
    repoStars: "Official Microsoft repo",
    provenanceNote: "Published stdio launch command · Previewed diff before write",
    scenario: "mcp",
    installCmd: (host) => `litespm install playwright --agent ${host.id}`,
    configSnippet: (host) =>
      host.format === "TOML"
        ? `[mcp_servers.playwright]\ncommand = "npx"\nargs = ["@playwright/mcp@latest"]`
        : `"mcpServers": {\n  "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] }\n}`,
    verifySummary: "litespm doctor OK (browser automation tools ready)",
  },
  postgres: {
    key: "postgres",
    label: "Databases",
    packageId: "mcp:builtin:mcp-registry:postgres",
    linkKey: "mcp:builtin:mcp-registry:postgres",
    name: "PostgreSQL MCP",
    kind: "MCP",
    publisher: "modelcontextprotocol",
    repo: "modelcontextprotocol/servers",
    repoStars: "Official MCP repo",
    provenanceNote: "Read-only query schema inspection · Reversible config write",
    scenario: "mcp",
    installCmd: (host) => `litespm install postgres --agent ${host.id}`,
    configSnippet: (host) =>
      host.format === "TOML"
        ? `[mcp_servers.postgres]\ncommand = "npx"\nargs = ["-y", "@modelcontextprotocol/server-postgres"]`
        : `"mcpServers": {\n  "postgres": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-postgres"] }\n}`,
    verifySummary: "litespm doctor OK (schema tools verified)",
  },
  "frontend design": {
    key: "frontend design",
    label: "UI Design",
    packageId: "skill:anthropics:frontend-design",
    linkKey: "skill:anthropics:frontend-design",
    name: "Frontend Design Skill",
    kind: "SKILL",
    publisher: "anthropics",
    repo: "anthropics/skills",
    repoStars: "Official Anthropic repo",
    provenanceNote: "Verified SKILL.md · Portable across 81 skill targets",
    scenario: "skills",
    installCmd: (host) => `litespm skills add anthropics/skills --skill frontend-design --agent ${host.id}`,
    configSnippet: (host) =>
      `# Writes portable SKILL.md into ${host.name}\n~/.agents/skills/frontend-design/SKILL.md\n# Tracked in local ledger with pre-image receipt`,
    verifySummary: "litespm list OK (frontend-design skill active)",
  },
};

export const HERO_HOSTS: HeroHostSpec[] = [
  { id: "claude-code", name: "Claude Code", configPath: "~/.claude.json", format: "JSON", hash: "sha256:9f4c2a" },
  { id: "cursor", name: "Cursor", configPath: "~/.cursor/mcp.json", format: "JSON", hash: "sha256:3b8e11" },
  { id: "codex", name: "Codex", configPath: "~/.codex/config.toml", format: "TOML", hash: "sha256:7d19f0" },
  { id: "gemini-cli", name: "Gemini CLI", configPath: "~/.gemini/settings.json", format: "JSON", hash: "sha256:4a62c8" },
];

interface ScriptLine {
  kind: "cmd" | "ok" | "out" | "dim" | "sha" | "written";
  text: string;
  badge?: string;
  delay?: number;
}

const SCENARIO_ORDER: ScenarioId[] = ["mcp", "skills", "undo"];

function buildScenarios(host: HeroHostSpec, preset: HeroPresetSpec): Record<
  ScenarioId,
  {
    title: string;
    description: string;
    lines: ScriptLine[];
  }
> {
  const isSkill = preset.kind === "SKILL";
  return {
    mcp: {
      title: "Install MCP",
      description: `Preview: ${isSkill ? "Context7" : preset.name} → ${host.name} (${host.format})`,
      lines: [
        { kind: "cmd", text: isSkill ? `litespm install context7 --agent ${host.id}` : preset.installCmd(host), delay: 220 },
        { kind: "ok", text: `✓ Verified source: ${isSkill ? "upstash/context7" : preset.repo}`, delay: 240 },
        { kind: "dim", text: `  Previewing ${host.format} diff for ${host.name}:`, delay: 180 },
        { kind: "out", text: host.format === "TOML" ? `  + ${host.configPath} → [mcp_servers.${isSkill ? "context7" : preset.key.replace(/\s+/g, "-")}]` : `  + ${host.configPath} → mcpServers.${isSkill ? "context7" : preset.key.replace(/\s+/g, "-")}`, delay: 200 },
        { kind: "sha", text: `  Pre-image backup saved`, badge: host.hash, delay: 240 },
        { kind: "written", text: `  Config written for ${host.name}`, badge: "✓ Written", delay: 220 },
        { kind: "written", text: `  Tool check: ${isSkill ? "tools/list OK" : preset.verifySummary}`, badge: "✓ Verified", delay: 240 },
      ],
    },
    skills: {
      title: "Add Skill",
      description: `Preview: ${isSkill ? preset.name : "PDF Skill"} → ${host.name}`,
      lines: [
        { kind: "cmd", text: isSkill ? preset.installCmd(host) : `litespm skills add anthropics/skills --skill pdf --agent ${host.id}`, delay: 220 },
        { kind: "ok", text: `✓ Verified SKILL.md frontmatter (${isSkill ? preset.repo : "anthropics/skills"})`, delay: 240 },
        { kind: "dim", text: `  Writing portable skill into ${host.name}:`, delay: 180 },
        { kind: "out", text: `  → ~/.agents/skills/${isSkill ? preset.key.replace(/\s+/g, "-") : "pdf"} (${host.name})`, delay: 200 },
        { kind: "sha", text: "  Ledger receipt recorded", badge: host.hash, delay: 220 },
        { kind: "written", text: `  Skill tracked in local ledger`, badge: "✓ Written", delay: 220 },
        { kind: "written", text: `  Tool check: ${isSkill ? preset.verifySummary : "litespm list OK (pdf active)"}`, badge: "✓ Verified", delay: 240 },
      ],
    },
    undo: {
      title: "Restore Backup",
      description: "Preview: byte-exact restore (blocked if edited later)",
      lines: [
        { kind: "cmd", text: `litespm restore inst_${host.id.replace(/-/g, "_")}_${preset.key.replace(/\s+/g, "_")}`, delay: 220 },
        { kind: "dim", text: `  Checking ${host.configPath} against pre-image hash...`, delay: 200 },
        { kind: "sha", text: "  Pre-image hash verified (no later edits)", badge: `${host.hash} matched`, delay: 240 },
        { kind: "written", text: `  Restored ${host.configPath} byte-for-byte`, badge: "✓ Restored", delay: 240 },
      ],
    },
  };
}

function renderCommandTokens(text: string) {
  const parts = text.split(" ");
  return parts.map((part, idx) => {
    const isBinary = idx === 0;
    const isSubcommand = idx === 1 || (parts[1] === "skills" && idx === 2);
    const isFlag = part.startsWith("--");
    const isFlagValue = idx > 0 && parts[idx - 1]?.startsWith("--");

    let cls = "text-zinc-100";
    if (isBinary) cls = "text-emerald-300 font-semibold";
    else if (isSubcommand) cls = "text-white font-medium";
    else if (isFlag) cls = "text-teal-300/80";
    else if (isFlagValue) cls = "text-amber-200/90";

    return (
      <span key={`${idx}-${part}`} className={cls}>
        {idx > 0 ? " " : ""}
        {part}
      </span>
    );
  });
}

function FormattedLine({ line }: { line: ScriptLine }) {
  if (line.kind === "cmd") {
    return (
      <div className="flex items-center font-medium tracking-[-0.01em] text-white">
        <span className="mr-2.5 select-none font-bold text-emerald-400">❯</span>
        <span>{renderCommandTokens(line.text)}</span>
      </div>
    );
  }
  if (line.kind === "sha") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 pl-4 text-zinc-300 sm:flex-nowrap">
        <span className="flex min-w-0 items-center gap-2">
          <span className="text-emerald-400/80" aria-hidden="true">·</span>
          <span className="min-w-0 break-words">{line.text.trimStart()}</span>
        </span>
        {line.badge && (
          <motion.span
            initial={{ opacity: 0, x: 6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.24, ease: "easeOut" }}
            className="inline-flex shrink-0 items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-emerald-300/90"
          >
            <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-400" aria-hidden="true" />
            {line.badge}
          </motion.span>
        )}
      </div>
    );
  }
  if (line.kind === "written") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 pl-4 text-zinc-100 sm:flex-nowrap">
        <span className="flex min-w-0 items-center gap-2">
          <span className="font-bold text-emerald-400" aria-hidden="true">✓</span>
          <span className="min-w-0 break-words">{line.text.trimStart()}</span>
        </span>
        {line.badge && (
          <motion.span
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 28 }}
            className="inline-flex shrink-0 items-center rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300"
          >
            {line.badge.replace(/^✓\s*/, "")}
          </motion.span>
        )}
      </div>
    );
  }
  if (line.kind === "ok") {
    return (
      <div className="flex items-center gap-2 pl-4 text-emerald-300/95">
        <span className="font-bold text-emerald-400" aria-hidden="true">✓</span>
        <span className="min-w-0 break-words">{line.text.replace(/^✓\s*/, "")}</span>
      </div>
    );
  }
  if (line.kind === "dim") {
    return (
      <div className="pl-4 text-zinc-400">
        {line.text.trimStart()}
      </div>
    );
  }
  return (
    <div className="pl-4 text-emerald-200/90">
      {line.text.trimStart()}
    </div>
  );
}

export function TerminalHero({
  className,
  hostsCount = 52,
  hostsLabel,
  framed = false,
  activeHost = "claude-code",
  activePreset = HERO_PRESETS.context7,
  interrupted = false,
}: {
  className?: string;
  hostsCount?: number;
  hostsLabel?: string;
  framed?: boolean;
  activeHost?: HeroHostId;
  activePreset?: HeroPresetSpec;
  interrupted?: boolean;
}) {
  const tabRefs = React.useRef<Record<ScenarioId, HTMLButtonElement | null>>({
    mcp: null,
    skills: null,
    undo: null,
  });
  const hostSpec = React.useMemo(
    () => HERO_HOSTS.find((h) => h.id === activeHost) ?? HERO_HOSTS[0],
    [activeHost],
  );
  const scenarios = React.useMemo(() => buildScenarios(hostSpec, activePreset), [hostSpec, activePreset]);
  const [scenario, setScenario] = React.useState<ScenarioId>(activePreset.scenario);
  const [showDiff, setShowDiff] = React.useState(false);
  const activeScenario = scenarios[scenario];
  const lines = activeScenario.lines;

  const [paused, setPaused] = React.useState(false);
  const hoveredRef = React.useRef(false);
  const [visible, setVisible] = React.useState(lines.length);
  const [typed, setTyped] = React.useState("");
  const [streaming, setStreaming] = React.useState(!interrupted);
  const [copied, setCopied] = React.useState(false);
  const [runKey, setRunKey] = React.useState(0);

  // Sync scenario and immediately show populated state when visitor interrupts via search/chips
  React.useEffect(() => {
    setScenario(activePreset.scenario);
    if (interrupted) {
      setStreaming(false);
      setPaused(true);
      setVisible(scenarios[activePreset.scenario].lines.length);
      setTyped("");
    } else {
      setRunKey((k) => k + 1);
    }
  }, [activePreset, interrupted, scenarios]);

  // Smoothly replay staged line-by-line animation when host changes
  React.useEffect(() => {
    if (interrupted) {
      setVisible(lines.length);
      setTyped("");
    } else {
      setRunKey((k) => k + 1);
    }
  }, [activeHost, interrupted, lines.length]);

  // Smooth line-by-line staged CLI execution stream (command typed -> SHA-256 badge -> Written pill)
  React.useEffect(() => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      setVisible(lines.length);
      setTyped("");
      return;
    }
    if (!streaming || paused) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    setVisible(0);
    setTyped("");

    const runLine = (index: number) => {
      if (cancelled) return;
      if (hoveredRef.current) {
        timer = setTimeout(() => runLine(index), 120);
        return;
      }
      if (index >= lines.length) {
        return;
      }

      const line = lines[index];
      if (line.kind === "cmd") {
        let char = 0;
        const typeNext = () => {
          if (cancelled) return;
          if (hoveredRef.current) {
            timer = setTimeout(typeNext, 120);
            return;
          }
          char += 1;
          setTyped(line.text.slice(0, char));
          if (char < line.text.length) {
            timer = setTimeout(typeNext, 20);
          } else {
            timer = setTimeout(() => {
              if (cancelled) return;
              setVisible(index + 1);
              setTyped("");
              runLine(index + 1);
            }, 220);
          }
        };
        timer = setTimeout(typeNext, 110);
      } else {
        timer = setTimeout(() => {
          if (cancelled) return;
          if (hoveredRef.current) {
            timer = setTimeout(() => runLine(index), 120);
            return;
          }
          setVisible(index + 1);
          runLine(index + 1);
        }, line.delay ?? 210);
      }
    };

    runLine(0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [streaming, paused, scenario, runKey, lines]);

  // When paused mid-stream, show the complete active scenario cleanly
  React.useEffect(() => {
    if (paused) {
      setVisible(lines.length);
      setTyped("");
    }
  }, [paused, lines.length]);

  const currentCmdIndex =
    streaming && !paused
      ? lines.findIndex((l, i) => l.kind === "cmd" && i === visible)
      : -1;

  const copyCommand = () => {
    const cmd = lines.find((l) => l.kind === "cmd")?.text ?? "";
    if (!cmd) return;
    navigator.clipboard
      ?.writeText(cmd)
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => {});
  };

  const selectScenario = (id: ScenarioId) => {
    setScenario(id);
    setPaused(false);
    setStreaming(true);
    setRunKey((k) => k + 1);
  };

  const isExecuting = streaming && !paused && visible < lines.length;

  return (
    <div
      onMouseEnter={() => { hoveredRef.current = true; }}
      onMouseLeave={() => { hoveredRef.current = false; }}
      className={`relative overflow-hidden bg-[#090d0c] ${
        framed
          ? "rounded-[calc(1.1rem-1px)]"
          : "rounded-2xl border border-black/10 shadow-xl shadow-black/10 dark:border-white/10 dark:shadow-[0_24px_70px_-20px_rgba(16,185,129,0.28)]"
      } ${className ?? ""}`}
      aria-label="LiteSPM interactive CLI preview"
    >
      {/* Animated top execution beam while streaming */}
      <AnimatePresence>
        {isExecuting && (
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] overflow-hidden"
          >
            <motion.div
              className="h-full w-1/3 bg-gradient-to-r from-transparent via-emerald-400 to-transparent"
              animate={{ x: ["-100%", "400%"] }}
              transition={{ duration: 1.35, repeat: Infinity, ease: "easeInOut" }}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Accessible static summary for screen readers (avoids announcing typed characters) */}
      <span className="sr-only">
        CLI preview for {hostSpec.name} ({hostSpec.format} config at {hostSpec.configPath}):{" "}
        {lines.find((l) => l.kind === "cmd")?.text}
      </span>

      {/* Titlebar: macOS window dots + active config path + segmented scenario tabs + controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5 sm:px-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-rose-500/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-amber-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-emerald-500/80" />
          </span>
          <span className="hidden items-center gap-1.5 truncate font-mono text-[11px] text-zinc-400 sm:inline-flex">
            <Terminal className="h-3 w-3 shrink-0 text-emerald-400/80" aria-hidden="true" />
            <span className="truncate text-zinc-300">{hostSpec.configPath}</span>
            <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[9.5px] font-medium uppercase tracking-wider text-zinc-400">
              {hostSpec.format}
            </span>
          </span>
        </div>

        {/* 3 Segmented Scenario Tabs + Replay/Pause/Copy */}
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
          <div className="flex items-center rounded-lg border border-white/[0.07] bg-black/30 p-0.5" role="tablist" aria-label="CLI scenarios">
            {SCENARIO_ORDER.map((id, idx) => (
              <button
                key={id}
                ref={(el) => { tabRefs.current[id] = el; }}
                type="button"
                role="tab"
                aria-selected={scenario === id}
                tabIndex={scenario === id ? 0 : -1}
                onClick={() => selectScenario(id)}
                onKeyDown={(e) => {
                  let nextIdx: number | null = null;
                  if (e.key === "ArrowRight") nextIdx = (idx + 1) % SCENARIO_ORDER.length;
                  else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + SCENARIO_ORDER.length) % SCENARIO_ORDER.length;
                  else if (e.key === "Home") nextIdx = 0;
                  else if (e.key === "End") nextIdx = SCENARIO_ORDER.length - 1;
                  if (nextIdx !== null) {
                    e.preventDefault();
                    const nextId = SCENARIO_ORDER[nextIdx];
                    selectScenario(nextId);
                    tabRefs.current[nextId]?.focus();
                  }
                }}
                className={`relative whitespace-nowrap rounded-md px-2 py-1 font-mono text-[10.5px] transition-colors sm:px-2.5 sm:text-[11px] ${
                  scenario === id ? "font-medium text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {scenario === id && (
                  <motion.span
                    layoutId="terminal-tab-pill"
                    transition={{ type: "spring", stiffness: 460, damping: 34 }}
                    className="absolute inset-0 rounded-md border border-white/10 bg-white/[0.09] shadow-xs"
                    aria-hidden="true"
                  />
                )}
                <span className="relative">{scenarios[id].title}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setPaused((p) => !p);
              setStreaming(true);
            }}
            aria-label={paused ? "Play preview" : "Pause preview"}
            title={paused ? "Play preview" : "Pause preview"}
            className="ml-0.5 inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:ml-1 sm:min-h-0 sm:min-w-0"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setPaused(false);
              hoveredRef.current = false;
              setStreaming(true);
              setRunKey((k) => k + 1);
            }}
            aria-label="Replay preview"
            title="Replay preview"
            className="inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:min-h-0 sm:min-w-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={copyCommand}
            aria-label={copied ? `Copied for ${hostSpec.name}` : `Copy ${hostSpec.name} command`}
            title={copied ? `Copied for ${hostSpec.name}` : `Copy ${hostSpec.name} command`}
            className={`inline-flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:min-h-0 sm:min-w-0 ${
              copied ? "bg-emerald-500/15 text-emerald-300" : ""
            }`}
          >
            <AnimatePresence mode="wait" initial={false}>
              {copied ? (
                <motion.span
                  key="copied"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex items-center gap-1"
                >
                  <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  <span className="hidden font-mono text-[10px] font-medium text-emerald-300 sm:inline">
                    Copied
                  </span>
                </motion.span>
              ) : (
                <motion.span
                  key="copy"
                  initial={{ opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </div>
      </div>

      {/* Viewport with smooth host & tab crossfade */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Terminal output"
        aria-live="off"
        className="no-scrollbar relative flex h-[238px] flex-col justify-start overflow-x-hidden overflow-y-auto px-4 py-4 font-mono text-[11px] leading-[1.85] sm:h-[260px] sm:px-5 sm:text-[11.5px]"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={`${activeHost}-${scenario}`}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -5 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="flex flex-col gap-1.5"
          >
            {lines.slice(0, visible).map((line, i) => (
              <motion.div
                key={`${activeHost}-${scenario}-${i}`}
                initial={{ opacity: 0, y: 6, filter: "blur(3px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="whitespace-pre"
              >
                <FormattedLine line={line} />
              </motion.div>
            ))}

            {currentCmdIndex !== -1 && (
              <div className="flex items-center whitespace-pre font-medium tracking-[-0.01em] text-white">
                <span className="mr-2.5 select-none font-bold text-emerald-400">❯</span>
                <span>{renderCommandTokens(typed)}</span>
                <span className="cursor-blink ml-0.5 inline-block h-[14px] w-[7px] translate-y-[1px] rounded-[1px] bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]" />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Execution Progress Line */}
      <div className="h-[1.5px] w-full bg-white/[0.05]" aria-hidden="true">
        <motion.div
          className="h-full bg-gradient-to-r from-emerald-500/40 via-emerald-400 to-teal-300"
          initial={false}
          animate={{ width: `${Math.round((Math.min(visible, lines.length) / lines.length) * 100)}%` }}
          transition={{ duration: 0.28, ease: "easeOut" }}
        />
      </div>

      {/* Smoothly Animated Expandable Config Diff Preview */}
      <AnimatePresence initial={false}>
        {showDiff && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden border-t border-white/[0.08] bg-black/45"
          >
            <div className="px-4 py-3 font-mono text-[11px] leading-relaxed text-emerald-200/90">
              <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500">
                <span>
                  {scenario === "skills"
                    ? `Target: ~/.agents/skills/${activePreset.kind === "SKILL" ? activePreset.key.replace(/\s+/g, "-") : "pdf"}/SKILL.md`
                    : scenario === "undo"
                      ? `Target: ${hostSpec.configPath} (${hostSpec.format} — restore backup)`
                      : `Target: ${hostSpec.configPath} (${hostSpec.format})`}
                </span>
                <span className="text-emerald-400/80">--dry-run</span>
              </div>
              <pre className="overflow-x-auto whitespace-pre text-emerald-300/95">
                {scenario === "skills"
                  ? activePreset.kind === "SKILL"
                    ? activePreset.configSnippet(hostSpec)
                    : `# Writes portable SKILL.md into ${hostSpec.name}\n~/.agents/skills/pdf/SKILL.md\n# Tracked in local ledger with pre-image receipt`
                  : scenario === "undo"
                    ? `# Restores ${hostSpec.configPath} byte-for-byte from backup\n# Verified pre-image SHA-256: ${hostSpec.hash}\n# Aborts if file was modified after install`
                    : activePreset.kind === "SKILL"
                      ? HERO_PRESETS.context7.configSnippet(hostSpec)
                      : activePreset.configSnippet(hostSpec)}
              </pre>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Footer Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-white/[0.02] px-4 py-2 font-mono text-[10.5px] text-zinc-400">
        <div className="flex items-center gap-2.5">
          <span>{activeScenario.description}</span>
          <button
            type="button"
            aria-expanded={showDiff}
            onClick={() => setShowDiff((v) => !v)}
            className="rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-emerald-300 transition-colors hover:border-emerald-400/40 hover:bg-emerald-500/10"
          >
            {showDiff ? "Hide diff" : "Preview diff"}
          </button>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-emerald-400/90">
          <span className="inline-flex h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
          {hostsLabel ?? `${hostsCount} MCP hosts`}
        </span>
      </div>
    </div>
  );
}
