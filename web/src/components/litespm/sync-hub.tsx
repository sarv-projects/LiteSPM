"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { Check, Terminal } from "lucide-react";

interface SyncNode {
  id: string;
  name: string;
  format: string;
  y: number;
  delay: number;
}

const SYNC_NODES: SyncNode[] = [
  { id: "claude-code", name: "Claude Code", format: "JSON", y: 34, delay: 0 },
  { id: "cursor", name: "Cursor", format: "JSON", y: 84, delay: 0.35 },
  { id: "windsurf", name: "Windsurf", format: "JSON", y: 134, delay: 0.7 },
  { id: "codex", name: "OpenAI Codex", format: "TOML", y: 184, delay: 1.05 },
  { id: "vscode", name: "VS Code", format: "JSONC", y: 234, delay: 1.4 },
  { id: "gemini-cli", name: "Gemini CLI", format: "JSON", y: 284, delay: 1.75 },
];

const HUB_X = 114;
const HUB_Y = 159;
const TARGET_X = 330;

function curvePath(targetY: number): string {
  const c1x = HUB_X + 86;
  const c2x = TARGET_X - 78;
  return `M ${HUB_X} ${HUB_Y} C ${c1x} ${HUB_Y}, ${c2x} ${targetY}, ${TARGET_X} ${targetY}`;
}

export function SyncHub() {
  const [hoveredNode, setHoveredNode] = React.useState<string | null>(null);
  const [activePulseIdx, setActivePulseIdx] = React.useState(0);
  const reducedMotion = false;

  React.useEffect(() => {
    const interval = setInterval(() => {
      setActivePulseIdx((prev) => (prev + 1) % SYNC_NODES.length);
    }, 1150);
    return () => clearInterval(interval);
  }, []);

  return (
    <div
      className="relative flex h-full min-h-[348px] flex-col justify-between overflow-hidden rounded-xl border border-white/[0.08] bg-[#070b0a] p-4"
      aria-label="LiteSPM syncing one install command across 6 AI coding apps"
    >
      {/* Subtle architectural dot matrix + core emerald radial glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          backgroundImage:
            "radial-gradient(rgba(52, 211, 153, 0.22) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
          maskImage:
            "radial-gradient(ellipse 85% 80% at 32% 50%, black 25%, transparent 85%)",
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-10 top-1/2 h-44 w-44 -translate-y-1/2 rounded-full bg-emerald-500/18 blur-3xl"
      />

      {/* Top status strip */}
      <div className="relative z-10 flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] font-medium text-zinc-200">
          <Terminal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          litespm install context7
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/12 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-300">
          <span className="relative flex h-1.5 w-1.5">
            {!reducedMotion && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            )}
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-400" />
          </span>
          6 apps synced
        </span>
      </div>

      {/* Main SVG Beam Diagram + Node Overlay */}
      <div className="relative z-10 my-2 flex-1">
        <svg
          viewBox="0 0 520 318"
          className="h-[248px] w-full select-none overflow-visible sm:h-[262px]"
          role="img"
          aria-label="Animated sync beams flowing from litespm hub to Claude Code, Cursor, Windsurf, OpenAI Codex, VS Code, and Gemini CLI"
        >
          <defs>
            <linearGradient id="litespm-beam-grad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.2" />
              <stop offset="55%" stopColor="#34d399" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#6ee7b7" stopOpacity="1" />
            </linearGradient>
            <filter id="litespm-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.6" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <radialGradient id="litespm-hub-core" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#34d399" stopOpacity="0.4" />
              <stop offset="100%" stopColor="#065f46" stopOpacity="0.06" />
            </radialGradient>
          </defs>

          {/* Concentric sonar rings around central hub */}
          <circle
            cx={HUB_X}
            cy={HUB_Y}
            r="56"
            fill="url(#litespm-hub-core)"
            className={reducedMotion ? "" : "litespm-hub-ring"}
          />
          <circle
            cx={HUB_X}
            cy={HUB_Y}
            r="44"
            fill="none"
            stroke="rgba(52,211,153,0.18)"
            strokeWidth="1"
            strokeDasharray="3 4"
          />

          {/* Curved Bezier tracks + animated emerald light pulses */}
          {SYNC_NODES.map((node, idx) => {
            const d = curvePath(node.y);
            const isHighlighted =
              hoveredNode === node.id || (!hoveredNode && activePulseIdx === idx);
            return (
              <g key={node.id}>
                {/* Base quiet track */}
                <path
                  d={d}
                  fill="none"
                  stroke={
                    isHighlighted
                      ? "rgba(52, 211, 153, 0.45)"
                      : "rgba(255, 255, 255, 0.1)"
                  }
                  strokeWidth={isHighlighted ? "1.8" : "1.2"}
                  style={{ transition: "stroke 240ms ease, stroke-width 240ms ease" }}
                />

                {/* Animated glowing beam sweep along the curve */}
                {!reducedMotion && (
                  <path
                    d={d}
                    fill="none"
                    stroke="url(#litespm-beam-grad)"
                    strokeWidth={isHighlighted ? "2.4" : "1.8"}
                    strokeLinecap="round"
                    filter="url(#litespm-glow)"
                    className="litespm-sync-beam"
                    style={{ animationDelay: `${node.delay}s` }}
                  />
                )}

                {/* Traveling photon bead along each curve */}
                {!reducedMotion && (
                  <circle
                    r={isHighlighted ? "3.2" : "2.4"}
                    fill="#6ee7b7"
                    filter="url(#litespm-glow)"
                  >
                    <animateMotion
                      dur="2.4s"
                      begin={`${node.delay}s`}
                      repeatCount="indefinite"
                      path={d}
                    />
                  </circle>
                )}

                {/* Target node connector dot */}
                <circle
                  cx={TARGET_X}
                  cy={node.y}
                  r={isHighlighted ? "4" : "3"}
                  fill={isHighlighted ? "#34d399" : "#10b981"}
                  filter={isHighlighted ? "url(#litespm-glow)" : undefined}
                />

                {/* Target app pill card rendered inside SVG for pixel-perfect alignment */}
                <g
                  transform={`translate(${TARGET_X + 10}, ${node.y - 18})`}
                  onMouseEnter={() => setHoveredNode(node.id)}
                  onMouseLeave={() => setHoveredNode(null)}
                  style={{ cursor: "pointer" }}
                >
                  <rect
                    width="174"
                    height="36"
                    rx="10"
                    fill={
                      isHighlighted
                        ? "rgba(16, 185, 129, 0.14)"
                        : "rgba(255, 255, 255, 0.035)"
                    }
                    stroke={
                      isHighlighted
                        ? "rgba(52, 211, 153, 0.55)"
                        : "rgba(255, 255, 255, 0.1)"
                    }
                    strokeWidth="1"
                    style={{ transition: "fill 220ms ease, stroke 220ms ease" }}
                  />
                  <text
                    x="12"
                    y="15"
                    fill="#f4f4f5"
                    fontSize="11.5"
                    fontWeight="600"
                    fontFamily="var(--font-sans), ui-sans-serif, system-ui, sans-serif"
                  >
                    {node.name}
                  </text>
                  <text
                    x="12"
                    y="28"
                    fill="#a1a1aa"
                    fontSize="9.5"
                    fontFamily="var(--font-mono), ui-monospace, monospace"
                  >
                    {node.format} · native
                  </text>

                  {/* Right synced pill */}
                  <rect
                    x="114"
                    y="9"
                    width="50"
                    height="18"
                    rx="9"
                    fill={
                      isHighlighted
                        ? "rgba(16, 185, 129, 0.25)"
                        : "rgba(16, 185, 129, 0.12)"
                    }
                  />
                  <text
                    x="139"
                    y="21"
                    textAnchor="middle"
                    fill="#6ee7b7"
                    fontSize="9.5"
                    fontWeight="600"
                    fontFamily="var(--font-mono), ui-monospace, monospace"
                  >
                    ✓ synced
                  </text>
                </g>
              </g>
            );
          })}

          {/* Central litespm Hub Badge */}
          <g transform={`translate(${HUB_X - 54}, ${HUB_Y - 30})`}>
            <rect
              width="108"
              height="60"
              rx="14"
              fill="#0c1512"
              stroke="rgba(52, 211, 153, 0.55)"
              strokeWidth="1.4"
              filter="url(#litespm-glow)"
            />
            <circle cx="20" cy="22" r="4" fill="#34d399" />
            <text
              x="30"
              y="26"
              fill="#ffffff"
              fontSize="13"
              fontWeight="700"
              fontFamily="var(--font-mono), ui-monospace, monospace"
            >
              litespm
            </text>
            <text
              x="14"
              y="45"
              fill="#6ee7b7"
              fontSize="9.5"
              fontFamily="var(--font-mono), ui-monospace, monospace"
            >
              1 cmd → 50+ apps
            </text>
          </g>
        </svg>
      </div>

      {/* Bottom micro-footer */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5 text-[11.5px] text-zinc-400">
        <motion.span
          key={hoveredNode ?? activePulseIdx}
          initial={{ opacity: 0, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2 }}
          className="inline-flex items-center gap-1.5 text-zinc-300"
        >
          <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          Synced{" "}
          <span className="font-medium text-emerald-300">
            {SYNC_NODES.find((n) => n.id === hoveredNode)?.name ??
              SYNC_NODES[activePulseIdx].name}
          </span>
        </motion.span>
        <span className="font-mono text-[10.5px] text-zinc-500">
          Zero cloud proxy · Local files only
        </span>
      </div>
    </div>
  );
}
