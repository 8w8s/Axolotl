import { spawnSync } from "node:child_process";
import { Agent, createServer, request } from "node:http";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServers } from "../src/cli/fixtures.js";
import type { FixtureServers } from "../src/cli/fixtures.js";
import { createCliRuntime } from "../src/cli/runtime.js";
import { isLoopbackUrl } from "../src/core/config.js";
import { runBenchmark } from "../src/core/runner.js";
import { scoreRun } from "../src/core/scoring.js";
import type { BenchmarkResult, SuiteId } from "../src/core/types.js";
import { testCheck, testConfig, testResult, testTarget } from "./helpers.js";

let fixtures: FixtureServers;
const proxies: Server[] = [];

/** A tiny forward proxy. "cache" ignores the origin when caching, "hang" swallows slow requests. */
async function proxy(mode: "transparent" | "cache" | "hang"): Promise<string> {
  const cache = new Map<string, string>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/");
    if (mode === "hang" && url.pathname === "/slow") return;
    const cacheable = mode === "cache" && url.pathname === "/cache" && !req.headers["cache-control"];
    const hit = cacheable ? cache.get(url.pathname) : undefined;
    if (hit !== undefined) {
      res.writeHead(200, { "Access-Control-Allow-Origin": "*", "Content-Type": "text/plain" });
      res.end(hit);
      return;
    }
    const upstream = request(url, { method: req.method, headers: req.headers }, (reply) => {
      if (cacheable) {
        let body = "";
        reply.on("data", (chunk) => { body += String(chunk); });
        reply.on("end", () => cache.set(url.pathname, body));
      }
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.on("aborted", () => res.destroy());
      reply.pipe(res);
    });
    upstream.on("error", () => res.destroy());
    req.pipe(upstream);
  });
  proxies.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no port");
  return `http://127.0.0.1:${address.port}`;
}

async function proxied(mode: "transparent" | "cache" | "hang", suite: SuiteId): Promise<BenchmarkResult> {
  const config = testConfig({ suites: [suite], timeoutMs: 3000, targets: [{ label: mode, proxyUrl: await proxy(mode) }] });
  const runtime = await createCliRuntime(config, fixtures);
  try {
    return await runBenchmark(config, runtime, { fixtures: fixtures.origins });
  } finally {
    await runtime.close();
  }
}

const status = (result: BenchmarkResult, id: string) =>
  result.checks.find((check) => check.id === id && check.targetId === "target-1")?.status;

beforeAll(async () => { fixtures = await startFixtureServers(); });
afterAll(async () => {
  for (const server of proxies) {
    server.closeAllConnections();
    server.close();
  }
  await fixtures.close();
});

describe("regressions", () => {
  it("identifies a web proxy given only a url, from inside its late frame", async () => {
    const site = createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(req.url === "/frame"
        ? "<script>window.__ZL = {}; window.__zlSwCtl = {};</script>"
        : "<script>setTimeout(() => document.body.append(Object.assign(document.createElement('iframe'), { src: '/frame' })), 900)</script><body></body>");
    });
    proxies.push(site);
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done));
    const address = site.address() as { port: number };
    const config = testConfig({ targets: [{ label: "web", url: `http://127.0.0.1:${address.port}/` }] });
    const runtime = await createCliRuntime(config, fixtures);
    try {
      expect((await runtime.metadata()).identifications["target-1"]?.engine).toBe("zeolite");
    } finally {
      await runtime.close();
    }
  }, 60000);

  it("treats IPv6 loopback as local", () => {
    expect(isLoopbackUrl("http://[::1]:8080")).toBe(true);
  });

  it("does not fail a transparent forward proxy for relaying the leak probe", async () => {
    expect(status(await proxied("transparent", "security"), "security-leak")).toBe("unknown");
  }, 60000);

  it("catches a proxy cache that ignores the origin", async () => {
    expect(status(await proxied("cache", "security"), "security-cache")).toBe("fail");
  }, 60000);

  it("does not pass the timeout check for a proxy that just hangs", async () => {
    expect(status(await proxied("hang", "reliability"), "reliability-timeout")).not.toBe("pass");
  }, 60000);

  it("keeps harness wall time out of the speed ratio", () => {
    const targets = [
      testTarget({ id: "native-1", baselineFor: "target-1" }),
      testTarget({ id: "target-1", kind: "proxy" })
    ];
    const check = (targetId: string, id: string, durationMs: number) =>
      testCheck({ targetId, id, durationMs, suite: "performance" });
    const scored = scoreRun(testResult({
      targets,
      checks: [
        check("native-1", "performance-load", 10), check("target-1", "performance-load", 20),
        check("native-1", "performance-resources", 900), check("target-1", "performance-resources", 900)
      ]
    }));
    expect(scored.categories.find((item) => item.targetId === "target-1" && item.suite === "performance")?.speedRatio).toBeCloseTo(0.5);
  });

  it("prints help for run --help without running anything", () => {
    const bin = fileURLToPath(new URL("../bin/axolotl.mjs", import.meta.url));
    const out = spawnSync(process.execPath, [bin, "run", "--help", "--config", "/nonexistent"], { encoding: "utf8" });
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Usage:");
  });
});

it("closes the truncated response so a connection-reusing proxy is not left waiting", async () => {
  const agent = new Agent({ keepAlive: true }); // how real proxies talk upstream
  const started = Date.now();
  await new Promise<void>((resolve, reject) => {
    request(`${fixtures.primary}/partial`, { agent }, (res) => {
      res.resume();
      res.on("close", resolve);
    }).on("error", reject).end();
  });
  agent.destroy();
  expect(Date.now() - started).toBeLessThan(2000);
});
