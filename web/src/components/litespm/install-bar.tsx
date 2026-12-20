"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Terminal } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * The install command bar: one dark strip with the exact command and a copy
 * button with a spring Copy -> Check morph and brief confirmation pill.
 */
export function InstallBar({
  command,
  label = "Install",
  hostName,
  copyLabel,
  copiedLabel,
  className,
  compact,
}: {
  command: string;
  label?: string;
  hostName?: string;
  copyLabel?: string;
  copiedLabel?: string;
  className?: string;
  compact?: boolean;
}) {
  const resolvedCopyLabel = copyLabel ?? `Copy ${label.toLowerCase()} command`;
  const resolvedCopiedLabel =
    copiedLabel ?? (hostName ? `Copied for ${hostName}` : `Copied ${label.toLowerCase()} command`);
  const pillText = hostName ? `Copied for ${hostName}` : "Copied";
  const [copied, setCopied] = React.useState(false);

  const copy = React.useCallback(async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = command;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        // Fallback no-op in restricted clipboard environments
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }, [command]);

  return (
    <div
      className={cn(
        "relative flex items-stretch overflow-hidden rounded-lg border bg-[oklch(0.16_0.01_163)] transition-colors duration-200",
        copied
          ? "border-emerald-500/75 shadow-[0_0_0_1px_rgba(16,185,129,0.28)]"
          : "border-border/70",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex items-center gap-1.5 border-r border-white/10 bg-white/[0.04] px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-emerald-300",
          compact && "px-2.5",
        )}
      >
        <Terminal className="h-3.5 w-3.5" />
        {!compact && label}
      </span>
      <code
        className={cn(
          "min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed sm:text-[12.5px] text-[oklch(0.93_0.01_163)]",
          compact && "px-3 py-2 text-[11.5px]",
        )}
        title={command}
      >
        {command}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? resolvedCopiedLabel : resolvedCopyLabel}
        title={copied ? resolvedCopiedLabel : resolvedCopyLabel}
        className={cn(
          "relative flex shrink-0 items-center gap-1.5 border-l border-white/10 bg-white/[0.04] px-3.5 text-[11.5px] font-medium text-white/75 transition-colors hover:bg-brand/15 hover:text-brand",
          compact && "px-3",
          copied && "bg-emerald-500/15 text-emerald-300",
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={{ scale: 0.65, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.65, opacity: 0 }}
              transition={{ type: "spring", stiffness: 520, damping: 28 }}
              className="inline-flex items-center gap-1"
            >
              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              {!compact && (
                <span className="whitespace-nowrap font-mono text-[10.5px] font-semibold text-emerald-300">
                  {pillText}
                </span>
              )}
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={{ scale: 0.8, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.8, opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="inline-flex items-center"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </motion.span>
          )}
        </AnimatePresence>
        <span className="sr-only" role="status">
          {copied ? resolvedCopiedLabel : ""}
        </span>
      </button>
    </div>
  );
}
