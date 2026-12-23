"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { CheckCircle2, GitBranch, Loader2, MessageSquare, Package, Send, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useApp } from "@/lib/litespm/router";

const KINDS = [
  { id: "publisher", label: "I publish a package — get it listed / fix its record" },
  { id: "listing-correction", label: "A listing's data is wrong" },
  { id: "general", label: "General feedback about this site" },
];

const STANDARDS = [
  {
    icon: Package,
    title: "What gets a listing",
    body: "MCP servers published to the official registry, skills in public SKILL.md repositories, and plugins that ship a manifest plus a version-pinned git source.",
  },
  {
    icon: GitBranch,
    title: "What makes it installable",
    body: "Verified metadata and a live endpoint for servers; a fetchable source for skills; a pinned commit for plugins. Everything else stays discovery-only — stated up front, never hidden.",
  },
  {
    icon: Sparkles,
    title: "Publisher identity is preserved",
    body: "Your publisher name, repository link, and release tags travel with the listing everywhere it appears. Updates and corrections sync automatically.",
  },
];

export function PublishView() {
  const navigate = useApp((s) => s.navigate);
  const [kind, setKind] = React.useState("publisher");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [listing, setListing] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [state, setState] = React.useState<"idle" | "sending" | "sent">("idle");

  const [fallbackUrl, setFallbackUrl] = React.useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setState("sending");
    try {
      const response = await fetch("/api/litespm/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, name, email, listing, message }),
      });
      const data = (await response.json()) as {
        ok?: boolean;
        errors?: Record<string, string>;
        fallback?: boolean;
        fallbackUrl?: string;
      };
      if (response.ok && data.ok) {
        if (data.fallback && data.fallbackUrl) {
          setFallbackUrl(data.fallbackUrl);
        }
        setState("sent");
      } else {
        setErrors(data.errors ?? { form: "Something went wrong — please try again." });
        setState("idle");
      }
    } catch {
      setErrors({ form: "Network error — please try again." });
      setState("idle");
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-12 sm:px-6">
      {/* Hero */}
      <div>
        <p className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-brand">
          Publish
        </p>
        <h1 className="mt-2 text-[clamp(2rem,4vw,2.75rem)] font-semibold leading-[1.06] tracking-[-0.04em]">
          Submit a tool or skill.
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
          Share your GitHub repository or MCP server to make it installable across 50+ AI apps.
        </p>
      </div>

      {/* Form */}
      <section className="mt-8 min-w-0 rounded-2xl border border-border/70 bg-card p-5 sm:p-6" aria-labelledby="form-title">
        <h2 id="form-title" className="sr-only">
          Submit a listing or correction
        </h2>

        {state === "sent" ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            className="rounded-xl border border-brand/30 bg-brand-soft/70 p-6 text-center"
          >
            <CheckCircle2 className="mx-auto h-8 w-8 text-brand" />
            <p className="mt-3 text-[15px] font-semibold">
              {fallbackUrl ? "Submission prepared for GitHub" : "Received — thank you."}
            </p>
            <p className="mx-auto mt-1.5 max-w-[42ch] text-[13px] leading-relaxed text-muted-foreground">
              {fallbackUrl
                ? "Click below to post your submission on GitHub Issues."
                : "We'll review your listing and email you when it goes live."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-3">
              {fallbackUrl && (
                <a
                  href={fallbackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-9 items-center justify-center rounded-xl bg-brand px-4 text-[13px] font-semibold text-brand-foreground hover:bg-brand/90"
                >
                  Post to GitHub Issues →
                </a>
              )}
              <Button
                variant="outline"
                className="rounded-xl"
                onClick={() => {
                  setState("idle");
                  setMessage("");
                  setListing("");
                  setFallbackUrl(null);
                }}
              >
                Submit another
              </Button>
              <Button
                className="rounded-xl bg-brand text-brand-foreground hover:bg-brand/90"
                onClick={() => navigate("/marketplace")}
              >
                Browse the catalog
              </Button>
            </div>
          </motion.div>
        ) : (
          <form className="space-y-4" onSubmit={submit} noValidate>
            <div>
              <Label htmlFor="feedback-listing" className="text-[12.5px]">
                GitHub repository or package URL
              </Label>
              <Input
                id="feedback-listing"
                value={listing}
                onChange={(e) => setListing(e.target.value)}
                aria-invalid={Boolean(errors.listing)}
                placeholder="https://github.com/owner/repo"
                className="mt-1.5 h-10 rounded-lg font-mono text-[12.5px]"
              />
              {errors.listing && (
                <p className="mt-1 text-[11.5px] text-destructive">{errors.listing}</p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="feedback-email" className="text-[12.5px]">
                  Email
                </Label>
                <Input
                  id="feedback-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 h-10 rounded-lg text-[13px]"
                  aria-invalid={Boolean(errors.email)}
                />
                {errors.email && (
                  <p className="mt-1 text-[11.5px] text-destructive">{errors.email}</p>
                )}
              </div>
              <div>
                <Label htmlFor="feedback-name" className="text-[12.5px]">
                  Your name
                </Label>
                <Input
                  id="feedback-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ada Lovelace"
                  className="mt-1.5 h-10 rounded-lg text-[13px]"
                  aria-invalid={Boolean(errors.name)}
                />
                {errors.name && <p className="mt-1 text-[11.5px] text-destructive">{errors.name}</p>}
              </div>
            </div>

            <div>
              <Label htmlFor="feedback-kind" className="text-[12.5px]">
                Type of request
              </Label>
              <Select value={kind} onValueChange={setKind}>
                <SelectTrigger id="feedback-kind" className="mt-1.5 h-10 rounded-lg text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="feedback-message" className="text-[12.5px]">
                Notes
              </Label>
              <Textarea
                id="feedback-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={
                  kind === "publisher"
                    ? "Short description or anything we should know…"
                    : "What needs to be updated?"
                }
                className="mt-1.5 min-h-[100px] rounded-lg text-[13px]"
                aria-invalid={Boolean(errors.message)}
              />
              {errors.message && (
                <p className="mt-1 text-[11.5px] text-destructive">{errors.message}</p>
              )}
            </div>

            {errors.form && (
              <p className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">
                {errors.form}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <Button
                type="submit"
                disabled={state === "sending"}
                className="h-10 rounded-xl bg-brand px-5 text-[13.5px] font-semibold text-brand-foreground hover:bg-brand/90"
              >
                {state === "sending" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Sending…
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" /> Submit
                  </>
                )}
              </Button>
              <p className="text-[11.5px] text-muted-foreground">
                We&apos;ll only email you about your listing.
              </p>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
