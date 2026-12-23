import { describe, expect, it } from "vitest";
import {
  arithmeticMean,
  COMPOSITE_FORMULA,
  compositeRun,
  geometricMean,
  normalizedSpeedRatio,
  scoreRun,
  securityGate,
  statusFromObservation,
  timingSummary
} from "../src/core/scoring.js";
import { testCheck, testConfig, testResult, testTarget } from "./helpers.js";

describe("scoring", () => {
  it("maps observations to explicit statuses", () => {
    expect(statusFromObservation({ value: true })).toBe("pass");
    expect(statusFromObservation({ value: false })).toBe("fail");
    expect(statusFromObservation({ value: { partial: true } })).toBe("partial");
    expect(statusFromObservation({ errorKind: "timeout" })).toBe("dnf");
    expect(statusFromObservation({ errorKind: "boot" })).toBe("boot-fail");
    expect(statusFromObservation({ errorKind: "challenge" })).toBe("challenge");
    expect(statusFromObservation({})).toBe("unknown");
  });

  it("uses arithmetic and geometric means only for valid inputs", () => {
    expect(arithmeticMean([1, 0.5, 0])).toBe(0.5);
    expect(arithmeticMean([])).toBeNull();
    expect(geometricMean([1, 4])).toBe(2);
    expect(geometricMean([0, 4])).toBeNull();
    expect(normalizedSpeedRatio([{ baselineMs: 100, targetMs: 50 }, { baselineMs: 200, targetMs: 100 }])).toBe(2);
    expect(normalizedSpeedRatio([{ baselineMs: 0, targetMs: 50 }])).toBeNull();
  });

  it("reports timing medians, ranges, and unknown samples", () => {
    const results = [10, 20, 30, 40].map((durationMs) => testCheck({ durationMs }));
    expect(timingSummary(results)).toEqual({ medianMs: 25, minMs: 10, maxMs: 40, sampleCount: 4 });
    expect(timingSummary([testCheck({ durationMs: "unknown" })])).toEqual({
      medianMs: "unknown",
      minMs: "unknown",
      maxMs: "unknown",
      sampleCount: 0
    });
  });

  it("excludes a proxy check when its paired native baseline fails", () => {
    const targets = [
      testTarget({ id: "native-1", baselineFor: "target-1" }),
      testTarget({ id: "target-1", label: "proxy", kind: "proxy" })
    ];
    const result = testResult({
      targets,
      checks: [
        testCheck({ targetId: "native-1", status: "fail" }),
        testCheck({ targetId: "target-1", targetLabel: "proxy", status: "fail" })
      ]
    });
    const scored = scoreRun(result);
    const category = scored.categories.find((candidate) => candidate.targetId === "target-1" && candidate.suite === "fidelity");
    expect(category?.failed).toBe(0);
    expect(category?.excluded).toBe(1);
    expect(category?.score).toBeNull();
    expect(scored.exclusions[0]?.reason).toBe("Native baseline was fail");
  });

  it("scores a proxy failure against a passing paired baseline", () => {
    const targets = [
      testTarget({ id: "native-1", baselineFor: "target-1" }),
      testTarget({ id: "target-1", label: "proxy", kind: "proxy" })
    ];
    const result = testResult({
      targets,
      checks: [
        testCheck({ targetId: "native-1", status: "pass" }),
        testCheck({ targetId: "target-1", targetLabel: "proxy", status: "fail" })
      ]
    });
    const category = scoreRun(result).categories.find((candidate) => candidate.targetId === "target-1" && candidate.suite === "fidelity");
    expect(category?.score).toBe(0);
    expect(category?.failed).toBe(1);
    expect(category?.gate).toBe("fail");
  });

  it("keeps security unknown when evidence is missing and fails on a failure", () => {
    const proxy = testTarget({ id: "target-1", kind: "proxy" });
    const passing = testResult({
      targets: [proxy],
      checks: [testCheck({
        id: "security-headers",
        suite: "security",
        procedure: "security-headers",
        targetId: "target-1"
      })]
    });
    expect(securityGate(scoreRun(passing).categories)).toBe("pass");
    const unknown = testResult({
      targets: [proxy],
      checks: [testCheck({
        id: "security-headers",
        suite: "security",
        procedure: "security-headers",
        targetId: "target-1",
        status: "unknown",
        reason: "Unavailable"
      })]
    });
    expect(securityGate(scoreRun(unknown).categories)).toBe("unknown");
    const failed = testResult({
      targets: [proxy],
      checks: [testCheck({
        id: "security-headers",
        suite: "security",
        procedure: "security-headers",
        targetId: "target-1",
        status: "fail"
      })]
    });
    expect(securityGate(scoreRun(failed).categories)).toBe("fail");
  });

  it("publishes normalized inputs for an opt-in composite", () => {
    const proxy = testTarget({ id: "target-1", label: "proxy", kind: "proxy" });
    const result = testResult({
      config: testConfig({ composite: { weights: { fidelity: 1, performance: 3 } } }),
      targets: [testTarget(), proxy],
      checks: [
        testCheck({ targetId: "target-1", status: "pass" }),
        testCheck({ id: "performance-load", suite: "performance", procedure: "performance-load", targetId: "target-1", status: "fail" }),
        testCheck({ id: "security-headers", suite: "security", procedure: "security-headers", targetId: "target-1", status: "pass" })
      ]
    });
    const scored = scoreRun(result);
    const composite = compositeRun({ ...result, categories: scored.categories, exclusions: scored.exclusions });
    expect(composite?.formula).toBe(COMPOSITE_FORMULA);
    expect(composite?.targets).toHaveLength(1);
    expect(composite?.targets[0]).toMatchObject({ targetId: "target-1", score: 25, gate: "pass", securityGate: "pass" });
    expect(composite?.targets[0]?.inputs).toEqual([
      { suite: "fidelity", score: 100, weight: 1, normalizedWeight: 0.25 },
      { suite: "performance", score: 0, weight: 3, normalizedWeight: 0.75 }
    ]);
  });

  it("withholds a composite when security fails", () => {
    const proxy = testTarget({ id: "target-1", kind: "proxy" });
    const result = testResult({
      config: testConfig({ composite: { weights: { fidelity: 1 } } }),
      targets: [proxy],
      checks: [
        testCheck({ targetId: "target-1", status: "pass" }),
        testCheck({ id: "security-headers", suite: "security", procedure: "security-headers", targetId: "target-1", status: "fail" })
      ]
    });
    const scored = scoreRun(result);
    const composite = compositeRun({ ...result, categories: scored.categories, exclusions: scored.exclusions });
    expect(composite?.targets[0]).toMatchObject({ score: null, gate: "fail", securityGate: "fail" });
    expect(composite?.targets[0]?.reason).toContain("Security gate failed");
  });

  it("withholds a composite when security evidence is unknown", () => {
    const proxy = testTarget({ id: "target-1", kind: "proxy" });
    const result = testResult({
      config: testConfig({ composite: { weights: { fidelity: 1 } } }),
      targets: [proxy],
      checks: [
        testCheck({ targetId: "target-1", status: "pass" }),
        testCheck({ id: "security-headers", suite: "security", procedure: "security-headers", targetId: "target-1", status: "unknown" })
      ]
    });
    const scored = scoreRun(result);
    const composite = compositeRun({ ...result, categories: scored.categories, exclusions: scored.exclusions });
    expect(composite?.targets[0]).toMatchObject({ score: null, gate: "unknown", securityGate: "unknown" });
  });
});
