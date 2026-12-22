#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, configWithOverrides, parseConfig, plannedNetworkActivity, resolveTargets } from "../core/config.js";
import { createReports, redactValue } from "../core/reports.js";
import { HarnessError, RunnerCancelledError, runBenchmark } from "../core/runner.js";
import { securityGate } from "../core/scoring.js";
import type { AxolotlConfig } from "../core/types.js";
import { startConfiguredAdapters } from "./adapters.js";
import { startFixtureServers } from "./fixtures.js";
import { createCliRuntime } from "./runtime.js";
import { serveWebDirectory } from "./serve.js";

interface CliOptions {
  configPath: string;
  url?: string;
  suites?: string;
  iterations?: number;
  label?: string;
  allowExternal: boolean;
  strict: boolean;
  engineLabel?: string;
  engineVersion?: string;
  seed?: number;
  port: number;
}

const HELP = `Axolotl proxy benchmark

Usage:
  npx axolotl init
  npx axolotl run [--config ./axolotl.config.json]
  npx axolotl run --url https://example.com --suite redirects,iframes --allow-external
  npx axolotl run --iterations 5 --label my-proxy
  npx axolotl run [--engine-label name] [--engine-version version]
  npx axolotl serve [--port 4173]

External targets need externalTargets: true and explicit consent. The --allow-external flag supplies both for this invocation.`;

function optionsFor(args: string[]): CliOptions {
  const options: CliOptions = { configPath: "./axolotl.config.json", allowExternal: false, strict: false, port: 4173 };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = () => {
      const value = args[index + 1];
      if (!value) throw new ConfigError(`Missing value for ${arg}`);
      index += 1;
      return value;
    };
    if (arg === "--config") options.configPath = next();
    else if (arg === "--url") options.url = next();
    else if (arg === "--suite") options.suites = next();
    else if (arg === "--iterations") options.iterations = Number(next());
    else if (arg === "--label") options.label = next();
    else if (arg === "--engine-label") options.engineLabel = next();
    else if (arg === "--engine-version") options.engineVersion = next();
    else if (arg === "--seed") options.seed = Number(next());
    else if (arg === "--port") options.port = Number(next());
    else if (arg === "--allow-external") options.allowExternal = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.label = "help";
    else throw new ConfigError(`Unknown option: ${arg}`);
  }
  if (options.port !== undefined && (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)) {
    throw new ConfigError("--port must be an integer from 0 to 65535");
  }
  return options;
}

async function readConfig(path: string): Promise<AxolotlConfig> {
  const file = resolve(path);
  if (!existsSync(file)) throw new ConfigError(`Configuration not found: ${path}. Run npx axolotl init first`);
  let input: unknown;
  try {
    input = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`Could not parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseConfig(input);
}

function commitHash(): string {
  if (process.env.AXOLOTL_REPOSITORY_COMMIT) return process.env.AXOLOTL_REPOSITORY_COMMIT;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

async function initCommand(options: CliOptions): Promise<number> {
  const destination = resolve(options.configPath);
  if (existsSync(destination)) {
    console.log(`Configuration already exists: ${options.configPath}`);
    return 0;
  }
  const example = fileURLToPath(new URL("../../axolotl.config.example.json", import.meta.url));
  const content = await readFile(example, "utf8");
  await writeFile(destination, content, { encoding: "utf8", flag: "wx" });
  console.log(`Created ${options.configPath} with loopback fixtures and external targets disabled`);
  return 0;
}

async function runCommand(options: CliOptions): Promise<number> {
  const base = await readConfig(options.configPath);
  const config = configWithOverrides(base, {
    url: options.url,
    suites: options.suites,
    iterations: options.iterations,
    label: options.label,
    allowExternal: options.allowExternal,
    engineLabel: options.engineLabel,
    engineVersion: options.engineVersion
  });
  if (options.seed !== undefined) config.seed = options.seed;
  const parsed = parseConfig(config);
  const targets = resolveTargets(parsed, "cli");
  console.log("Plan:");
  console.log(JSON.stringify(redactValue({
    label: parsed.label,
    targets,
    suites: parsed.suites,
    iterations: parsed.iterations,
    timeoutMs: parsed.timeoutMs,
    network: plannedNetworkActivity(parsed)
  }), null, 2));
  const fixtures = await startFixtureServers();
  let adapters: Awaited<ReturnType<typeof startConfiguredAdapters>> | undefined;
  let runtime: Awaited<ReturnType<typeof createCliRuntime>> | undefined;
  try {
    adapters = await startConfiguredAdapters(parsed);
    const activeAdapters = adapters;
    runtime = await createCliRuntime(activeAdapters.config, fixtures);
    const activeRuntime = runtime;
    const result = await runBenchmark(activeAdapters.config, activeRuntime, {
      fixtures: fixtures.origins,
      repositoryCommit: commitHash(),
      onEvent: (event) => {
        if (event.type === "check-end") console.log(`${event.result.status} ${event.result.targetId} ${event.result.id} iteration ${event.result.iteration}`);
      }
    });
    const reports = createReports(result);
    const output = resolve(parsed.output);
    await mkdir(output, { recursive: true });
    await Promise.all(Object.entries(reports).map(([name, content]) => writeFile(resolve(output, name), content, "utf8")));
    console.log(`Results written to ${parsed.output}`);
    for (const category of result.categories) {
      if (category.total > 0) console.log(`${category.suite} ${category.targetId}: ${category.score ?? "unknown"} (${category.gate})`);
    }
    if (options.strict && (result.checks.some((check) => check.scored && ["fail", "boot-fail", "dnf"].includes(check.status)) || securityGate(result.categories) === "fail")) return 1;
    return 0;
  } finally {
    try {
      await runtime?.close();
    } finally {
      try {
        await adapters?.stop();
      } finally {
        await fixtures.close();
      }
    }
  }
}

async function serveCommand(options: CliOptions): Promise<number> {
  const root = fileURLToPath(new URL("../../dist/web", import.meta.url));
  if (!existsSync(root)) throw new HarnessError("Web build not found. Run npm run build first");
  const fixtures = await startFixtureServers();
  let web: Awaited<ReturnType<typeof serveWebDirectory>> | undefined;
  try {
    web = await serveWebDirectory(root, options.port);
    const activeWeb = web;
    console.log(`Axolotl web UI: ${activeWeb.url}`);
    console.log(`Fixture origins: ${fixtures.primary}, ${fixtures.secondary}`);
    console.log(`Leak catcher: ${fixtures.leakCatcher}`);
    await new Promise<void>((resolveStop) => {
      const stop = () => resolveStop();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    return 0;
  } finally {
    try {
      await web?.close();
    } finally {
      await fixtures.close();
    }
  }
}

export async function main(args: string[]): Promise<number> {
  try {
    const command = args[0] ?? "--help";
    if (command === "--help" || command === "-h" || command === "help") {
      console.log(HELP);
      return 0;
    }
    if (command === "--version" || command === "-v") {
      console.log("0.1.0");
      return 0;
    }
    const options = optionsFor(args.slice(1));
    if (command === "init") return await initCommand(options);
    if (command === "run") return await runCommand(options);
    if (command === "serve") return await serveCommand(options);
    throw new ConfigError(`Unknown command: ${command}`);
  } catch (error) {
    if (error instanceof RunnerCancelledError) {
      console.error("Run cancelled");
      return 1;
    }
    if (error instanceof ConfigError) {
      console.error(`Configuration error: ${error.message}`);
      return error.exitCode;
    }
    if (error instanceof HarnessError) {
      console.error(`Harness error: ${error.message}`);
      return error.exitCode;
    }
    console.error(`Harness error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}).catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
