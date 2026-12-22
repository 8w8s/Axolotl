import { describe, expect, it, vi } from "vitest";
import { definitionsForSuites } from "../src/core/registry.js";
import { RunnerCancelledError, runBenchmark } from "../src/core/runner.js";
import type { CheckObservation, RunMode, Runtime, RuntimeContext } from "../src/core/types.js";
import { testConfig, testMetadata } from "./helpers.js";

function mockRuntime(
  execute: (context: RuntimeContext) => Promise<CheckObservation>,
  mode: RunMode = "cli"
): Runtime {
  return {
    mode,
    metadata: async () => testMetadata(mode),
    capabilities: async () => ({}),
    execute
  };
}

describe("runner", () => {
  it("runs shared definitions and records the planned check order", async () => {
    const config = testConfig({ suites: ["redirects"] });
    const starts: string[] = [];
    const result = await runBenchmark(config, mockRuntime(async () => ({ value: true })), {
      onEvent: (event) => {
        if (event.type === "check-start") starts.push(event.checkId);
      }
    });
    const expected = definitionsForSuites(config.suites, "cli").map((definition) => definition.id);
    expect(result.checks).toHaveLength(expected.length);
    expect(result.checks.every((check) => check.status === "pass")).toBe(true);
    expect(result.runOrder[0]?.targetRuns[0]?.checkIds).toEqual(starts);
    expect(result.runOrder[0]?.checkIds).toEqual(starts);
    expect(result.composite).toBeNull();
  });

  it("rotates fixture targets between iterations", async () => {
    const config = testConfig({
      targets: [{ label: "proxy", proxyUrl: "http://127.0.0.1:8080" }],
      iterations: 4,
      seed: 1729
    });
    const result = await runBenchmark(config, mockRuntime(async () => ({ value: true })));
    const firstTargets = result.runOrder.map((order) => order.targetIds[0]);
    expect(firstTargets).toContain("target-1");
    expect(firstTargets).toContain("native-1");
  });

  it("runs native baselines first for external documents", async () => {
    const config = testConfig({
      targets: [{ label: "external", url: "https://example.com" }],
      externalTargets: true,
      externalConsent: true,
      iterations: 3
    });
    const result = await runBenchmark(config, mockRuntime(async () => ({ value: true })));
    for (const order of result.runOrder) {
      const first = result.targets.find((target) => target.id === order.targetIds[0]);
      expect(first?.kind).toBe("native");
    }
    expect(result.checks.every((check) => check.id === "external-document")).toBe(true);
  });

  it("cancels even when the runtime ignores its abort signal", async () => {
    const controller = new AbortController();
    const pending = mockRuntime(() => new Promise<CheckObservation>(() => {}));
    const promise = runBenchmark(testConfig(), pending, {
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === "check-start") queueMicrotask(() => controller.abort());
      }
    });
    await expect(promise).rejects.toBeInstanceOf(RunnerCancelledError);
  });

  it("classifies an exceeded deadline as dnf", async () => {
    vi.useFakeTimers();
    try {
      const pending = mockRuntime(() => new Promise<CheckObservation>(() => {}));
      const promise = runBenchmark(testConfig({ timeoutMs: 100 }), pending);
      await vi.advanceTimersByTimeAsync(0);
      await vi.runAllTimersAsync();
      const result = await promise;
      expect(result.checks.length).toBeGreaterThan(0);
      expect(result.checks.every((check) => check.status === "dnf")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves challenge classifications from runtime errors", async () => {
    const challenge = mockRuntime(async () => {
      const error = new Error("controlled");
      error.name = "ChallengeError";
      throw error;
    });
    const result = await runBenchmark(testConfig(), challenge);
    expect(result.checks.every((check) => check.status === "challenge")).toBe(true);
  });
});
