#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

const d1Dir = path.join(process.cwd(), "tmp-d1");
const seedNum = (name) => Number.parseInt(name.slice(5, -4), 10);
const seeds = readdirSync(d1Dir)
  .filter((f) => /^seed-\d+\.sql$/.test(f))
  .sort((a, b) => seedNum(a) - seedNum(b));

const files = ["schema.sql", ...seeds];
const isWin = process.platform === "win32";
const bin = isWin ? "npx.cmd" : "npx";

for (let i = 0; i < files.length; i++) {
  const file = path.join("tmp-d1", files[i]);
  console.log(`[${i + 1}/${files.length}] Executing ${file} on remote D1 litespm-db...`);
  execFileSync(bin, ["wrangler", "d1", "execute", "litespm-db", "--remote", "--yes", `--file=${file}`], {
    stdio: "inherit",
    shell: isWin,
  });
}
console.log(`D1_REMOTE_PUSH_DONE files=${files.length}`);
