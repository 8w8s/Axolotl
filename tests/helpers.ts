import { DEFAULT_CONFIG } from "../src/core/config.js";
import type {
  AxolotlConfig,
  BenchmarkResult,
  CheckResult,
  ResolvedTarget,
  RunMetadata
} from "../src/core/types.js";

export function testConfig(overrides: Partial<AxolotlConfig> = {}): AxolotlConfig {
  return {
    ...DEFAULT_CONFIG,
    suites: ["fidelity"],
    iterations: 1,
    timeoutMs: 1000,
    ...overrides,
    targets: overrides.targets ?? [],
    viewport: overrides.viewport ?? { ...DEFAULT_CONFIG.viewport }
  };
}

export function testMetadata(mode: "cli" | "hosted" = "cli"): RunMetadata {
  return {
    browser: mode === "cli" ? "chromium" : "test-browser",
    browserVersion: "1",
    os: "test",
    host: "localhost",
    engineLabel: "unknown",
    engineVersion: "unknown",
    engineVersions: {},
    nodeVersion: mode === "cli" ? "24" : "not-applicable",
    mode,
    viewport: { width: 1280, height: 720 },
    isolatedWorld: mode === "cli",
    isolationReason: mode === "cli" ? "test isolated world" : "test shared context",
    contextIsolation: mode === "cli" ? "browser-context" : "iframe",
    contextIsolationReason: "test",
    proxyHooksMayAffectHarness: mode === "hosted",
    repositoryCommit: "test",
    identifications: {}
  };
}

export function testTarget(overrides: Partial<ResolvedTarget> = {}): ResolvedTarget {
  return {
    id: "native",
    label: "native baseline",
    kind: "native",
    scope: "fixture",
    ...overrides
  };
}

export function testCheck(overrides: Partial<CheckResult> = {}): CheckResult {
  return {
    id: "fidelity-dom",
    suite: "fidelity",
    title: "DOM and URL fidelity",
    procedure: "dom-fidelity",
    targetId: "native",
    targetLabel: "native baseline",
    iteration: 1,
    status: "pass",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:00.001Z",
    durationMs: 1,
    expectation: "Fixture expectation",
    metrics: {},
    unknownReasons: {},
    scored: true,
    ...overrides
  };
}

export function testResult(overrides: Partial<BenchmarkResult> = {}): BenchmarkResult {
  const config = overrides.config ?? testConfig();
  return {
    schemaVersion: "1.0.0",
    runId: "run-test",
    label: "test",
    mode: "cli",
    startedAt: "2026-01-01T00:00:00.000Z",
    finishedAt: "2026-01-01T00:00:01.000Z",
    config,
    configHash: "hash",
    metadata: testMetadata(),
    runOrder: [],
    targets: [testTarget()],
    checks: [],
    categories: [],
    exclusions: [],
    composite: null,
    ...overrides
  };
}
