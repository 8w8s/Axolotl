import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServers } from "../src/cli/fixtures.js";
import type { FixtureServers } from "../src/cli/fixtures.js";
import { createCliRuntime } from "../src/cli/runtime.js";
import type { CliRuntime } from "../src/cli/runtime.js";
import { createReports } from "../src/core/reports.js";
import { definitionsForSuites } from "../src/core/registry.js";
import { runBenchmark } from "../src/core/runner.js";
import type { BenchmarkResult } from "../src/core/types.js";
import { SUITES } from "../src/core/types.js";
import { testConfig } from "./helpers.js";

let fixtures: FixtureServers;
let runtime: CliRuntime;
let result: BenchmarkResult;

beforeAll(async () => {
  fixtures = await startFixtureServers();
  const config = testConfig({ suites: [...SUITES], timeoutMs: 5000 });
  runtime = await createCliRuntime(config, fixtures);
  result = await runBenchmark(config, runtime, {
    fixtures: fixtures.origins,
    repositoryCommit: "test"
  });
}, 180000);

afterAll(async () => {
  await runtime?.close();
  await fixtures?.close();
});

describe("CLI browser run", () => {
  it("covers every local definition without an unexpected failure", () => {
    const expected = definitionsForSuites([...SUITES], "cli").map((definition) => definition.id).sort();
    expect(result.checks.map((check) => check.id).sort()).toEqual(expected);
    const unexpected = result.checks.filter((check) => {
      if (check.id === "reliability-classification") return check.status !== "challenge";
      if (check.id === "performance-resources") return !["pass", "partial"].includes(check.status);
      return check.status !== "pass";
    });
    expect(unexpected.map((check) => ({ id: check.id, status: check.status, reason: check.reason }))).toEqual([]);
  });

  it("uses isolated worlds and fresh browser contexts", () => {
    expect(result.metadata.isolatedWorld).toBe(true);
    expect(result.metadata.contextIsolation).toBe("browser-context");
    expect(result.metadata.identifications).toEqual({});
    expect(result.checks.find((check) => check.id === "fidelity-dom")?.raw).toMatchObject({ isolatedWorld: true });
  });

  it("records controlled reliability outcomes and performance unknowns", () => {
    const timeout = result.checks.find((check) => check.id === "reliability-timeout");
    expect(timeout?.status).toBe("pass");
    expect(timeout?.actual).toMatchObject({ classification: "dnf" });
    const performance = result.checks.find((check) => check.id === "performance-load");
    expect(performance?.metrics.firstLoadMs).toEqual(expect.any(Number));
    expect(performance?.metrics.secondLoadMs).toEqual(expect.any(Number));
    expect(performance?.metrics.cpu).toBe("unknown");
    expect(performance?.metrics.memory).toBe("unknown");
    expect(performance?.unknownReasons.cpu).toBeTruthy();
    expect(performance?.unknownReasons.memory).toBeTruthy();
  });

  it("observes the native leak reference and redacts every report", () => {
    const leak = result.checks.find((check) => check.id === "security-leak");
    expect(leak?.actual).toMatchObject({ reachedCatcher: true, expectedReach: true });
    const reports = createReports(result);
    expect(Object.keys(reports).sort()).toEqual(["results.csv", "results.json", "results.md", "runs.jsonl"]);
    for (const content of Object.values(reports)) {
      expect(content).not.toContain("fixture-token");
      expect(content).not.toContain("fixture-value");
    }
  });
});
