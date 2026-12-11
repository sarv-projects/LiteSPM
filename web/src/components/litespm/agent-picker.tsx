"use client";

import * as React from "react";
import { Check, Cpu, Search, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { useApp } from "@/lib/litespm/router";
import facts from "@/lib/litespm/site-facts.json";

export interface AgentOption {
  id: string;
  name: string;
  kind: "mcp" | "skill" | "both";
  remoteCapable?: boolean;
  configPath?: string;
}

const POPULAR_AGENTS: AgentOption[] = [
  { id: "claude-code", name: "Claude Code", kind: "both", remoteCapable: true, configPath: "~/.claude.json" },
  { id: "cursor", name: "Cursor", kind: "both", remoteCapable: true, configPath: "~/.cursor/mcp.json" },
  { id: "codex", name: "OpenAI Codex", kind: "both", remoteCapable: true, configPath: "~/.codex/config.toml" },
  { id: "opencode", name: "OpenCode", kind: "both", remoteCapable: true, configPath: "~/.config/opencode/opencode.jsonc" },
  { id: "cline", name: "Cline", kind: "both", remoteCapable: true, configPath: "~/.cline/data/settings/cline_mcp_settings.json" },
  { id: "gemini-cli", name: "Gemini CLI", kind: "both", remoteCapable: true, configPath: "~/.gemini/settings.json" },
  { id: "github-copilot", name: "GitHub Copilot", kind: "both", remoteCapable: true },
  { id: "pi-agent", name: "Pi Agent", kind: "both", remoteCapable: true, configPath: "~/.pi/agent/mcp.json" },
  { id: "grok-build", name: "Grok Build", kind: "both", remoteCapable: true, configPath: "~/.grok/config.toml" },
  { id: "roo", name: "Roo Code", kind: "both", remoteCapable: true, configPath: "<project>/.roo/mcp.json" },
  { id: "windsurf", name: "Windsurf", kind: "both", remoteCapable: true },
  { id: "claude-desktop", name: "Claude Desktop", kind: "mcp", remoteCapable: false },
];

let cachedAgents: AgentOption[] | null = null;

export function AgentPickerButton({ className }: { className?: string }) {
  const selectedAgent = useApp((s) => s.selectedAgent);
  const setAgentPickerOpen = useApp((s) => s.setAgentPickerOpen);
  const hydrateSelectedAgent = useApp((s) => s.hydrateSelectedAgent);

  React.useEffect(() => {
    hydrateSelectedAgent();
  }, [hydrateSelectedAgent]);

  return (
    <button
      type="button"
      onClick={() => setAgentPickerOpen(true)}
      aria-label={selectedAgent ? `Selected agent: ${selectedAgent}. Click to change` : "Choose your agent"}
      className={cn(
        "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors",
        selectedAgent
          ? "border-brand/50 bg-brand-soft text-brand"
          : "border-border/70 bg-card text-muted-foreground hover:border-brand/40 hover:text-foreground",
        className,
      )}
    >
      <Cpu className="h-3.5 w-3.5 shrink-0" />
      <span className="max-w-[96px] truncate">{selectedAgent ?? "Choose agent"}</span>
    </button>
  );
}

export function AgentPickerModal() {
  const open = useApp((s) => s.agentPickerOpen);
  const setOpen = useApp((s) => s.setAgentPickerOpen);
  const selectedAgent = useApp((s) => s.selectedAgent);
  const setSelectedAgent = useApp((s) => s.setSelectedAgent);
  const [query, setQuery] = React.useState("");
  const [agents, setAgents] = React.useState<AgentOption[]>(() => cachedAgents ?? POPULAR_AGENTS);

  React.useEffect(() => {
    if (!open || cachedAgents) return;
    fetch("/api/litespm/agents")
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { agents?: Array<{ slug?: string; id?: string; name: string; remoteMcp?: boolean; remoteCapable?: boolean; configPath?: string }>; hosts?: Array<{ id: string; name: string; remoteCapable?: boolean; configPath?: string }> } | null) => {
        const list = data?.agents?.length ? data.agents : data?.hosts;
        if (!list?.length) return;
        const merged: AgentOption[] = list.map((h) => ({
          id: ("id" in h && h.id) ? h.id : (("slug" in h && h.slug) ? h.slug : h.name.toLowerCase().replace(/\s+/g, "-")),
          name: h.name,
          kind: "both" as const,
          remoteCapable: ("remoteMcp" in h ? h.remoteMcp : undefined) ?? h.remoteCapable,
          configPath: h.configPath,
        }));
        cachedAgents = merged;
        setAgents(merged);
      })
      .catch(() => {});
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? agents.filter((a) => a.id.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
    : agents;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Choose your AI agent"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 p-4 pt-20 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border/70 px-4 py-3">
          <div>
            <h2 className="text-[14px] font-semibold">Choose your AI agent</h2>
            <p className="text-[12px] text-muted-foreground">
              Remembered across Marketplace, Bundles, and install commands.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close agent picker"
            onClick={() => setOpen(false)}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="border-b border-border/60 px-4 py-2.5">
          <div className="flex items-center gap-2 rounded-lg border border-border/70 bg-background px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${facts.hosts} catalog hosts (Claude Code, Codex, Cursor, OpenCode…)`}
              className="w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>
        <div className="max-h-72 overflow-y-auto p-2">
          {selectedAgent && (
            <button
              type="button"
              onClick={() => {
                setSelectedAgent(null);
                setOpen(false);
              }}
              className="mb-1 flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[12.5px] text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            >
              <span>All agents (clear selection)</span>
              <span className="font-mono text-[11px]">reset</span>
            </button>
          )}
          {filtered.map((agent) => {
            const active = selectedAgent === agent.id;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  setSelectedAgent(agent.id);
                  setOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors",
                  active ? "bg-brand-soft text-brand" : "hover:bg-muted/60",
                )}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] font-medium">
                    <span>{agent.name}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{agent.id}</span>
                  </div>
                  {agent.configPath && (
                    <p className="truncate font-mono text-[11px] text-muted-foreground">{agent.configPath}</p>
                  )}
                </div>
                {active && <Check className="h-4 w-4 shrink-0 text-brand" />}
              </button>
            );
          })}
          {filtered.length === 0 && (
            <p className="px-3 py-6 text-center text-[12.5px] text-muted-foreground">
              No host matches &ldquo;{query}&rdquo;.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
