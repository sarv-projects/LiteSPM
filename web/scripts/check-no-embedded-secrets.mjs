#!/usr/bin/env node
// Gate: no provider credential — plaintext or encoded — belongs in the web
// source.
//
// The gateway has NO built-in fallback keys: a credential committed here is a
// credential anyone can spend, and encoding it as character codes only hides it
// from the plaintext pattern below. This gate fails on a plaintext key; the
// encoded-array form is reviewed by humans (see AUDIT.md), because a pattern
// that tries to decode arbitrary character-code arrays produces false
// positives on ordinary data tables.
//
// Usage: node scripts/check-no-embedded-secrets.mjs

import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.dirname(here);

const files = execFileSync(
  "git",
  ["ls-files", "--", "src", "scripts", "prisma", "next.config.ts", "package.json"],
  { cwd: webRoot, encoding: "utf8" },
)
  .split(/\r?\n/)
  .filter(Boolean);

const failures = [];

// Real key material has a distinctive prefix and enough length to avoid
// matching prose or examples.
const secretPatterns = [
  { name: "plaintext gsk_ credential", re: /\bgsk_[A-Za-z0-9]{20,}\b/ },
  { name: "plaintext nvapi- credential", re: /\bnvapi-[A-Za-z0-9_-]{20,}\b/ },
  { name: "plaintext Google API key (AIza)", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "plaintext OpenRouter credential (sk-or-v1-)", re: /\bsk-or-v1-[A-Za-z0-9]{20,}\b/ },
  { name: "plaintext GitHub classic token (ghp_)", re: /\bghp_[A-Za-z0-9]{36}\b/ },
  { name: "plaintext GitHub fine-grained token (github_pat_)", re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
];

for (const rel of files) {
  const abs = path.join(webRoot, rel);
  let text;
  try {
    text = readFileSync(abs, "utf8");
  } catch {
    continue;
  }
  for (const { name, re } of secretPatterns) {
    if (re.test(text)) failures.push(`${rel}: ${name}`);
  }
}

if (failures.length > 0) {
  console.error("Embedded credential check failed:");
  for (const failure of failures) console.error(`  ${failure}`);
  console.error(
    "Remove the credential from source and provide it through the deployment environment (for the LLM gateway: GROQ_API_KEY*).",
  );
  process.exit(1);
}

console.log(`Embedded credential check passed (${files.length} tracked files).`);
