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
    repoStars: "66.1k stars",
    provenanceNote: "Official Upstash server",
    scenario: "mcp",
    installCmd: (host) => `litespm install context7 --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "2 tools ready",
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
    provenanceNote: "Official GitHub server",
    scenario: "mcp",
    installCmd: (host) => `litespm install github --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "GitHub tools ready",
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
    provenanceNote: "Official Anthropic skill",
    scenario: "skills",
    installCmd: (host) => `litespm skills add anthropics/skills --skill pdf --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "PDF skill active",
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
    provenanceNote: "Official Microsoft server",
    scenario: "mcp",
    installCmd: (host) => `litespm install playwright --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "Browser tools ready",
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
    provenanceNote: "Official MCP server",
    scenario: "mcp",
    installCmd: (host) => `litespm install postgres --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "Database tools ready",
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
    provenanceNote: "Official Anthropic skill",
    scenario: "skills",
    installCmd: (host) => `litespm skills add anthropics/skills --skill frontend-design --agent ${host.id}`,
    configSnippet: () => "",
    verifySummary: "Frontend Design skill active",
  },
};

export const HERO_HOSTS: HeroHostSpec[] = [
  { id: "claude-code", name: "Claude Code", configPath: "Claude Code", format: "JSON", hash: "" },
  { id: "cursor", name: "Cursor", configPath: "Cursor", format: "JSON", hash: "" },
  { id: "codex", name: "Codex", configPath: "Codex", format: "TOML", hash: "" },
  { id: "gemini-cli", name: "Gemini CLI", configPath: "Gemini CLI", format: "JSON", hash: "" },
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
  const mcpName = isSkill ? "Context7" : preset.name;
  const mcpRepo = isSkill ? "upstash/context7" : preset.repo;
  const skillName = isSkill ? preset.name : "PDF Skill";
  const skillRepo = isSkill ? preset.repo : "anthropics/skills";
  return {
    mcp: {
      title: "Install MCP",
      description: `${mcpName} → ${host.name}`,
      lines: [
        { kind: "cmd", text: isSkill ? `litespm install context7 --agent ${host.id}` : preset.installCmd(host), delay: 220 },
        { kind: "dim", text: `  Found ${mcpRepo}`, delay: 200 },
        { kind: "ok", text: `✓ Added ${mcpName} → ${host.name}`, delay: 240 },
        { kind: "ok", text: `✓ ${isSkill ? "2 tools ready" : preset.verifySummary}`, delay: 220 },
        { kind: "dim", text: "  Backup saved — run litespm undo anytime", delay: 200 },
      ],
    },
    skills: {
      title: "Add Skill",
      description: `${skillName} → ${host.name}`,
      lines: [
        { kind: "cmd", text: isSkill ? preset.installCmd(host) : `litespm skills add anthropics/skills --skill pdf --agent ${host.id}`, delay: 220 },
        { kind: "dim", text: `  Found ${skillName} (${skillRepo})`, delay: 200 },
        { kind: "ok", text: `✓ Installed into ${host.name}`, delay: 240 },
        { kind: "ok", text: `✓ ${isSkill ? preset.verifySummary : "PDF skill active"}`, delay: 220 },
        { kind: "dim", text: "  Run litespm list to see installed skills", delay: 200 },
      ],
    },
    undo: {
      title: "Undo",
      description: `Revert ${host.name}`,
      lines: [
        { kind: "cmd", text: "litespm undo", delay: 220 },
        { kind: "dim", text: `  Restoring previous backup for ${host.name}...`, delay: 200 },
        { kind: "ok", text: `✓ Removed ${mcpName} cleanly`, delay: 240 },
        { kind: "ok", text: `✓ ${host.name} settings restored`, delay: 220 },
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
  const [hovered, setHovered] = React.useState(false);
  const [visible, setVisible] = React.useState(lines.length);
  const [typed, setTyped] = React.useState("");
  const [spinnerIdx, setSpinnerIdx] = React.useState<number | null>(null);
  const [isHolding, setIsHolding] = React.useState(false);
  const [streaming, setStreaming] = React.useState(!interrupted);
  const [copied, setCopied] = React.useState(false);
  const [runKey, setRunKey] = React.useState(0);
  const [tilt, setTilt] = React.useState({ rx: 0, ry: 0, gx: 50, gy: 25 });

  const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"];
  const HOLD_DURATION_MS = 2800;

  // Sync scenario and immediately show populated state when visitor interrupts via search/chips
  const prevPresetRef = React.useRef(activePreset);
  const prevHostRef = React.useRef(activeHost);
  React.useEffect(() => {
    setScenario(activePreset.scenario);
    if (interrupted) {
      setStreaming(false);
      setPaused(true);
      setVisible(scenarios[activePreset.scenario].lines.length);
      setTyped("");
      setSpinnerIdx(null);
      setIsHolding(false);
    } else if (prevPresetRef.current !== activePreset) {
      setRunKey((k) => k + 1);
    }
    prevPresetRef.current = activePreset;
  }, [activePreset, interrupted, scenarios]);

  // Smoothly replay staged line-by-line animation when host changes
  React.useEffect(() => {
    if (interrupted) {
      setVisible(lines.length);
      setTyped("");
      setSpinnerIdx(null);
      setIsHolding(false);
    } else if (prevHostRef.current !== activeHost) {
      setRunKey((k) => k + 1);
    }
    prevHostRef.current = activeHost;
  }, [activeHost, interrupted, lines.length]);

  // Living, looping CLI stream: show complete first frame on initial mount (never blank on load/tablet),
  // respect prefers-reduced-motion, then cycle character-by-character typing -> spinner -> cascade -> hold.
  const hasMountedOnceRef = React.useRef(false);
  React.useEffect(() => {
    if (!streaming || paused) return;

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      setVisible(lines.length);
      setTyped("");
      setSpinnerIdx(null);
      setIsHolding(false);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    const runLine = (index: number) => {
      if (cancelled) return;
      if (hoveredRef.current) {
        timer = setTimeout(() => runLine(index), 140);
        return;
      }
      if (index >= lines.length) {
        setIsHolding(true);
        const scheduleNext = () => {
          if (cancelled) return;
          if (hoveredRef.current) {
            timer = setTimeout(scheduleNext, 220);
            return;
          }
          setIsHolding(false);
          setScenario((prev) => {
            const nextIdx = (SCENARIO_ORDER.indexOf(prev) + 1) % SCENARIO_ORDER.length;
            return SCENARIO_ORDER[nextIdx];
          });
        };
        timer = setTimeout(scheduleNext, HOLD_DURATION_MS);
        return;
      }

      const line = lines[index];
      if (line.kind === "cmd") {
        let char = 0;
        const typeNext = () => {
          if (cancelled) return;
          if (hoveredRef.current) {
            timer = setTimeout(typeNext, 140);
            return;
          }
          char += 1;
          setTyped(line.text.slice(0, char));
          if (char < line.text.length) {
            const ch = line.text[char - 1];
            const cadence = ch === " " ? 44 : 26 + ((char * 7) % 14);
            timer = setTimeout(typeNext, cadence);
          } else {
            // Brief CLI spinner right after pressing Enter
            timer = setTimeout(() => {
              if (cancelled) return;
              setVisible(index + 1);
              setTyped("");
              let spinStep = 0;
              const spinNext = () => {
                if (cancelled) return;
                setSpinnerIdx(spinStep % SPINNER_FRAMES.length);
                spinStep += 1;
                if (spinStep < 6) {
                  timer = setTimeout(spinNext, 72);
                } else {
                  setSpinnerIdx(null);
                  runLine(index + 1);
                }
              };
              spinNext();
            }, 220);
          }
        };
        timer = setTimeout(typeNext, 160);
      } else {
        timer = setTimeout(() => {
          if (cancelled) return;
          if (hoveredRef.current) {
            timer = setTimeout(() => runLine(index), 140);
            return;
          }
          setVisible(index + 1);
          runLine(index + 1);
        }, (line.delay ?? 220) + 70);
      }
    };

    if (!hasMountedOnceRef.current) {
      hasMountedOnceRef.current = true;
      setVisible(lines.length);
      setTyped("");
      setSpinnerIdx(null);
      runLine(lines.length);
    } else {
      setVisible(0);
      setTyped("");
      setSpinnerIdx(null);
      setIsHolding(false);
      runLine(0);
    }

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
      setSpinnerIdx(null);
      setIsHolding(false);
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
    setIsHolding(false);
    setRunKey((k) => k + 1);
  };

  const onTerminalPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: Number(((0.5 - py) * 5.2).toFixed(2)),
      ry: Number(((px - 0.5) * 6.2).toFixed(2)),
      gx: Math.round(px * 100),
      gy: Math.round(py * 100),
    });
  };

  const onTerminalPointerLeave = () => {
    hoveredRef.current = false;
    setHovered(false);
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 25 });
  };

  const isExecuting = streaming && !paused && visible < lines.length;

  return (
    <div style={{ perspective: "1200px" }}>
    <div
      onMouseEnter={() => {
        hoveredRef.current = true;
        setHovered(true);
      }}
      onPointerMove={onTerminalPointerMove}
      onMouseLeave={onTerminalPointerLeave}
      style={{
        transform: `rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`,
        transition: hovered
          ? "transform 120ms cubic-bezier(0.22, 1, 0.36, 1)"
          : "transform 480ms cubic-bezier(0.22, 1, 0.36, 1)",
        transformStyle: "preserve-3d",
      }}
      className={`relative overflow-hidden bg-[#090d0c] ${
        framed
          ? "rounded-[calc(1.1rem-1px)]"
          : "rounded-2xl border border-black/10 shadow-xl shadow-black/10 dark:border-white/10 dark:shadow-[0_24px_70px_-20px_rgba(16,185,129,0.28)]"
      } ${className ?? ""}`}
      aria-label="LiteSPM interactive CLI preview"
    >
      {/* Subtle pointer-reactive glass specular highlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 transition-opacity duration-300"
        style={{
          opacity: hovered ? 1 : 0.45,
          background: `radial-gradient(360px circle at ${tilt.gx}% ${tilt.gy}%, rgba(52, 211, 153, 0.11), transparent 65%)`,
        }}
      />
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
        CLI preview for {hostSpec.name}:{" "}
        {lines.find((l) => l.kind === "cmd")?.text}
      </span>

      {/* Titlebar: macOS window dots + active config path + segmented scenario tabs + controls */}
      <div className="flex flex-col gap-2 border-b border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <div className="flex min-w-0 items-center justify-between gap-2.5 sm:justify-start">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-rose-500/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-amber-400/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-zinc-700 transition-colors hover:bg-emerald-500/80" />
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-[11px] text-zinc-400">
              <Terminal className="h-3 w-3 shrink-0 text-emerald-400/80" aria-hidden="true" />
              <span className="truncate text-zinc-300">Terminal — litespm</span>
            </span>
          </div>
        </div>

        {/* 3 Segmented Scenario Tabs + Replay/Pause/Copy */}
        <div className="flex min-w-0 max-w-full items-center justify-between gap-1.5 sm:justify-end sm:gap-1">
          <div className="flex min-w-0 items-center rounded-lg border border-white/[0.07] bg-black/30 p-0.5" role="tablist" aria-label="CLI scenarios">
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
                className={`relative inline-flex min-h-[44px] items-center whitespace-nowrap rounded-md px-2.5 py-1 font-mono text-[10.5px] transition-colors sm:min-h-0 sm:px-2.5 sm:text-[11px] ${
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

          <div className="flex shrink-0 items-center gap-0.5 sm:ml-1">
            <button
              type="button"
              onClick={() => {
                setPaused((p) => !p);
                setStreaming(true);
              }}
              aria-label={paused ? "Play preview" : "Pause preview"}
              title={paused ? "Play preview" : "Pause preview"}
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:min-h-0 sm:min-w-0"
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
              className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:min-h-0 sm:min-w-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={copyCommand}
              aria-label={copied ? `Copied for ${hostSpec.name}` : `Copy ${hostSpec.name} command`}
              title={copied ? `Copied for ${hostSpec.name}` : `Copy ${hostSpec.name} command`}
              className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 py-1.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-white sm:min-h-0 sm:min-w-0 ${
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
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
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

            {spinnerIdx !== null && (
              <div className="flex items-center gap-2 pl-4 text-emerald-300/85">
                <span className="inline-block w-3 text-center font-bold text-emerald-400" aria-hidden="true">
                  {SPINNER_FRAMES[spinnerIdx]}
                </span>
                <span className="text-zinc-400">
                  {scenario === "undo" ? "Restoring snapshot..." : "Connecting & verifying..."}
                </span>
              </div>
            )}

            {streaming && !paused && visible >= lines.length && spinnerIdx === null && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.25 }}
                className="mt-0.5 flex items-center whitespace-pre text-zinc-500"
              >
                <span className="mr-2.5 select-none font-bold text-emerald-400/70">❯</span>
                <span className="cursor-blink inline-block h-[13px] w-[6.5px] translate-y-[1px] rounded-[1px] bg-emerald-400/80 shadow-[0_0_8px_rgba(52,211,153,0.6)]" />
              </motion.div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Execution & Auto-Cycle Progress Line */}
      <div className="h-[2px] w-full overflow-hidden bg-white/[0.05]" aria-hidden="true">
        {isHolding && !paused && !hovered ? (
          <motion.div
            key={`hold-${scenario}-${runKey}`}
            className="h-full bg-gradient-to-r from-emerald-500/60 via-emerald-400 to-teal-300"
            initial={{ width: "0%" }}
            animate={{ width: "100%" }}
            transition={{ duration: HOLD_DURATION_MS / 1000, ease: "linear" }}
          />
        ) : (
          <motion.div
            className="h-full bg-gradient-to-r from-emerald-500/40 via-emerald-400 to-teal-300"
            initial={false}
            animate={{ width: `${Math.round((Math.min(visible, lines.length) / lines.length) * 100)}%` }}
            transition={{ duration: 0.28, ease: "easeOut" }}
          />
        )}
      </div>

      {/* Footer Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-white/[0.02] px-4 py-2 font-mono text-[10.5px] text-zinc-400">
        <span className="min-w-0 truncate">{activeScenario.description}</span>
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-emerald-400/90">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            {!paused && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
            )}
            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
          </span>
          {hostsLabel ?? "Works with 50+ AI apps"}
        </span>
      </div>
    </div>
    </div>
  );
}
