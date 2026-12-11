#!/usr/bin/env node
// postbuild.mjs — prepare the standalone tree the release workflow archives.
//
// Next's standalone output can copy a local `.env` into the traced tree. That
// file is deployment configuration, not application code; packaging it would
// publish the Turso token or an LLM key inside a release asset. Remove every
// `.env*` entry here, then copy the static assets and verify the tree the
// release expects.

import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");

if (!existsSync(standalone)) {
  console.log("postbuild: no .next/standalone (not a standalone build); nothing to do");
  process.exit(0);
}

// Vercel can leave a partial `.next/standalone` directory behind while using
// its own serverless output. Only a tree that actually contains server.js is
// the self-hosted standalone artifact this script exists to sanitize; anything
// else is a host build and must not be failed by a packaging check.
if (!existsSync(path.join(standalone, "server.js"))) {
  console.log("postbuild: .next/standalone/server.js is absent (host build); skipping standalone packaging");
  process.exit(0);
}

function removeEnvFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.name === ".env" || entry.name.startsWith(".env.")) {
      rmSync(fullPath, { recursive: true, force: true });
      console.log(`postbuild: removed ${path.relative(standalone, fullPath)} from the standalone tree`);
    } else if (entry.isDirectory()) {
      removeEnvFiles(fullPath);
    }
  }
}
removeEnvFiles(standalone);

cpSync(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"), {
  recursive: true,
  force: true,
});
cpSync(path.join(root, "public"), path.join(standalone, "public"), {
  recursive: true,
  force: true,
});

const required = [
  path.join(standalone, "server.js"),
  path.join(standalone, "data", "catalog.json"),
  path.join(standalone, ".next", "static"),
  path.join(standalone, "public"),
];
for (const file of required) {
  if (!existsSync(file)) {
    console.error(`postbuild: required standalone path is missing: ${file}`);
    process.exit(1);
  }
}
console.log("postbuild: standalone tree ready");
