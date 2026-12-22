#!/usr/bin/env node
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const entry = new URL("../dist/cli/main.js", import.meta.url);
if (!existsSync(entry)) {
  const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
  const config = fileURLToPath(new URL("../tsconfig.build.json", import.meta.url));
  const built = spawnSync(process.execPath, [tsc, "-p", config], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
await import(entry.href);
