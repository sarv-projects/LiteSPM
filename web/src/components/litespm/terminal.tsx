"use client";

import * as React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Check, Copy, Pause, Play, RotateCcw, Terminal } from "lucide-react";

export type ScenarioId = "mcp" | "skills" | "undo";

interface ScriptLine {
  kind: "cmd" | "ok" | "out" | "dim" | "header";
  text: string;
  delay?: number;
}

const SCENARIO_ORDER: ScenarioId[] = ["mcp", "skills", "undo"];

const SCENARIOS: Record<
  ScenarioId,
  {
    title: string;
    description: string;
    lines: ScriptLine[];
  }
> = {
  mcp: {
    title: "Install MCP",
    description: "Connect any MCP server in one command",
    lines: [
      { kind: "cmd", text: "litespm install context7 --agent claude-code --agent cursor", delay: 220 },
      { kind: "ok", text: "✓ Found io.github.upstash/context7 (Streamable HTTP)", delay: 240 },
      { kind: "dim", text: "  Previewing config changes (2 agents):", delay: 160 },
      { kind: "out", text: "  + ~/.claude.json       → mcpServers.context7", delay: 180 },
      { kind: "out", text: "  + ~/.cursor/mcp.json   → mcpServers.context7", delay: 180 },
      { kind: "ok", text: "✓ Automatic backup saved (SHA-256 verified)", delay: 220 },
      { kind: "ok", text: "✓ Ready in Claude Code and Cursor", delay: 240 },
    ],
  },
  skills: {
    title: "Add Skill",
    description: "Install portable SKILL.md workflows everywhere",
    lines: [
      { kind: "cmd", text: "litespm skills add anthropics/skills --skill pdf", delay: 220 },
      { kind: "ok", text: "✓ Cloned anthropics/skills (verified SKILL.md)", delay: 240 },
      { kind: "dim", text: "  Installing to detected agents:", delay: 160 },
      { kind: "out", text: "  → ~/.agents/skills/pdf (Claude Code, Codex, Cursor, Gemini CLI)", delay: 200 },
      { kind: "ok", text: "✓ Skill pdf installed and tracked in local ledger", delay: 240 },
    ],
  },
  undo: {
    title: "Restore Backup",
    description: "Restore from backup (blocked if the file was edited later)",
    lines: [
      { kind: "cmd", text: "litespm restore inst_user_mcp_context7", delay: 220 },
      { kind: "dim", text: "  Verifying pre-image backup hash...", delay: 180 },
      { kind: "ok", text: "✓ Pre-image SHA-256 matched (100% byte-exact)", delay: 220 },
      { kind: "ok", text: "✓ Restored ~/.claude.json and ~/.cursor/mcp.json", delay: 220 },
      { kind: "ok", text: "✓ Ledger entry removed — configs clean", delay: 220 },
    ],
  },
};

function FormattedLine({ line }: { line: ScriptLine }) {
  if (line.kind === "cmd") {
    return (
      <div className="font-semibold text-white">
        <span className="mr-2 font-bold text-emerald-400">$</span>
        <span>{line.text}</span>
      </div>
    );
  }
  if (line.kind === "ok") {
    return <span className="font-medium text-emerald-300">{line.text}</span>;
  }
  if (line.kind === "header") {
    return <span className="font-medium text-white/90">{line.text}</span>;
  }
  if (line.kind === "dim") {
    return <span className="text-white/50">{line.text}</span>;
  }
  return <span className="text-white/80">{line.text}</span>;
}

export function TerminalHero({
  className,
  hostsCount = 52,
  hostsLabel,
  framed = false,
}: {
  className?: string;
  hostsCount?: number;
  hostsLabel?: string;
  framed?: boolean;
}) {
  const tabRefs = React.useRef<Record<ScenarioId, HTMLButtonElement | null>>({
    mcp: null,
    skills: null,
    undo: null,
  });
  const [scenario, setScenario] = React.useState<ScenarioId>("mcp");
  const activeScenario = SCENARIOS[scenario];
  const lines = activeScenario.lines;

  const [paused, setPaused] = React.useState(false);
  const [hovered, setHovered] = React.useState(false);
  const [visible, setVisible] = React.useState(lines.length);
  const [typed, setTyped] = React.useState("");
  const [streaming, setStreaming] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [runKey, setRunKey] = React.useState(0);

  // Start smooth Koyeb-style auto-play after mount (respects prefers-reduced-motion)
  React.useEffect(() => {
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reduced) {
      setStreaming(true);
    }
  }, []);

  React.useEffect(() => {
    if (!streaming || paused || hovered) return;

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setVisible(lines.length);
      setTyped("");
      setStreaming(false);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    setVisible(0);
    setTyped("");

    const runLine = (index: number) => {
      if (cancelled) return;
      if (index >= lines.length) {
        // Hold completed output briefly, then smoothly advance to next tab
        timer = setTimeout(() => {
          if (cancelled) return;
          const nextIdx = (SCENARIO_ORDER.indexOf(scenario) + 1) % SCENARIO_ORDER.length;
          setScenario(SCENARIO_ORDER[nextIdx]);
          setRunKey((k) => k + 1);
        }, 3200);
        return;
      }

      const line = lines[index];
      if (line.kind === "cmd") {
        let char = 0;
        const typeNext = () => {
          if (cancelled) return;
          char += 1;
          setTyped(line.text.slice(0, char));
          if (char < line.text.length) {
            timer = setTimeout(typeNext, 22);
          } else {
            timer = setTimeout(() => {
              if (cancelled) return;
              setVisible(index + 1);
              setTyped("");
              runLine(index + 1);
            }, 220);
          }
        };
        timer = setTimeout(typeNext, 120);
      } else {
        timer = setTimeout(() => {
          if (cancelled) return;
          setVisible(index + 1);
          runLine(index + 1);
        }, line.delay ?? 200);
      }
    };

    runLine(0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [streaming, paused, hovered, scenario, runKey, lines]);

  // When paused or hovered mid-stream, show the complete active scenario cleanly
  React.useEffect(() => {
    if (paused || hovered) {
      setVisible(lines.length);
      setTyped("");
    }
  }, [paused, hovered, lines.length]);

  const currentCmdIndex =
    streaming && !paused && !hovered
      ? lines.findIndex((l, i) => l.kind === "cmd" && i === visible)
      : -1;

  const copyCommand = () => {
    const cmd = lines.find((l) => l.kind === "cmd")?.text ?? "";
    if (!cmd) return;
    navigator.clipboard.writeText(cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const selectScenario = (id: ScenarioId) => {
    setScenario(id);
    setVisible(SCENARIOS[id].lines.length);
    setTyped("");
    setRunKey((k) => k + 1);
  };

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={`relative overflow-hidden bg-[#0a0f0e] ${
        framed
          ? "rounded-[calc(1.1rem-1px)]"
          : "rounded-2xl border border-white/10 shadow-[0_24px_70px_-20px_rgba(16,185,129,0.28)]"
      } ${className ?? ""}`}
      aria-label="LiteSPM CLI preview"
    >
      {/* Clean macOS Titlebar */}
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.03] px-3.5 py-2.5 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
            <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
          </span>
          <span className="ml-1.5 hidden items-center gap-1.5 font-mono text-[11px] text-white/45 sm:inline-flex">
            <Terminal className="h-3 w-3 text-emerald-400" /> litespm
          </span>
        </div>

        {/* 3 Clean Tabs */}
        <div className="flex items-center gap-1" role="tablist" aria-label="CLI demo scenarios">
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
                scenario === id ? "font-semibold text-emerald-300" : "text-white/60 hover:text-white/90"
              }`}
            >
              {scenario === id && (
                <motion.span
                  layoutId="terminal-tab-pill"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className="absolute inset-0 rounded-md border border-emerald-400/35 bg-emerald-500/15"
                  aria-hidden="true"
                />
              )}
              <span className="relative">{SCENARIOS[id].title}</span>
            </button>
          ))}

          <button
            type="button"
            onClick={() => {
              setPaused((p) => !p);
              setStreaming(true);
            }}
            aria-label={paused ? "Play preview" : "Pause preview"}
            title={paused ? "Play preview" : "Pause preview"}
            className="ml-1 inline-flex rounded-md p-1 text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            {paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => {
              setPaused(false);
              setStreaming(true);
              setRunKey((k) => k + 1);
            }}
            aria-label="Replay animation"
            title="Replay animation"
            className="inline-flex rounded-md p-1 text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={copyCommand}
            aria-label="Copy command"
            title="Copy command"
            className="inline-flex rounded-md p-1 text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Viewport with smooth crossfade between tabs */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Terminal output"
        className="no-scrollbar flex h-[230px] flex-col justify-start overflow-x-auto overflow-y-auto px-4 py-4 font-mono text-[11px] leading-[1.85] sm:h-[256px] sm:px-5 sm:text-[12px]"
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={scenario}
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="flex flex-col gap-1"
          >
            {lines.slice(0, visible).map((line, i) => (
              <motion.div
                key={`${scenario}-${i}`}
                initial={streaming && !paused && !hovered ? { opacity: 0, y: 4 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="whitespace-pre"
              >
                <FormattedLine line={line} />
              </motion.div>
            ))}

            {currentCmdIndex !== -1 && (
              <div className="whitespace-pre font-semibold text-white">
                <span className="mr-2 font-bold text-emerald-400">$</span>
                <span>{typed}</span>
                <span className="cursor-blink ml-0.5 inline-block h-[13px] w-[7px] translate-y-[2px] bg-emerald-400" />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Subtle Progress Bar */}
      <div className="h-px w-full bg-white/[0.06]" aria-hidden="true">
        <div
          className="h-px bg-gradient-to-r from-emerald-500/0 via-emerald-400 to-teal-300 transition-[width] duration-300 ease-out"
          style={{ width: `${Math.round((Math.min(visible, lines.length) / lines.length) * 100)}%` }}
        />
      </div>

      {/* Footer Status Bar */}
      <div className="flex items-center justify-between gap-3 bg-white/[0.02] px-4 py-2 font-mono text-[10.5px] text-white/55">
        <span className="truncate">{activeScenario.description}</span>
        <span className="flex shrink-0 items-center gap-1.5 font-medium text-emerald-400/90">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          {hostsLabel ?? `50 published hosts (${hostsCount} on main)`}
        </span>
      </div>
    </div>
  );
}
