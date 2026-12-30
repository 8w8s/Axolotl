import { definitionById } from "./registry.js";
import { SUITES } from "./types.js";
import type {
  BenchmarkResult,
  CategoryScore,
  CheckObservation,
  CheckResult,
  CompositeResult,
  CompositeTargetResult,
  Status,
  SuiteId,
  TimingSummary
} from "./types.js";

const STATUS_POINTS: Partial<Record<Status, number>> = {
  pass: 1,
  partial: 0.5,
  fail: 0,
  "boot-fail": 0,
  dnf: 0
};

export function statusFromObservation(observation: CheckObservation): Status {
  if (observation.status) return observation.status;
  if (observation.errorKind === "boot") return "boot-fail";
  if (observation.errorKind === "timeout" || observation.errorKind === "dnf") return "dnf";
  if (observation.errorKind === "challenge") return "challenge";
  if (observation.errorKind === "harness") return "unknown";
  if (observation.value === undefined) return "unknown";
  if (typeof observation.value === "boolean") return observation.value ? "pass" : "fail";
  if (typeof observation.value === "object" && observation.value !== null) {
    const record = observation.value as Record<string, unknown>;
    if (typeof record.pass === "boolean") return record.pass ? "pass" : "fail";
    if (record.partial === true) return "partial";
  }
  return "unknown";
}

export function arithmeticMean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

export function geometricMean(values: number[]): number | null {
  const positive = values.filter((value) => Number.isFinite(value) && value > 0);
  if (positive.length !== values.length || positive.length === 0) return null;
  return Math.exp(positive.reduce((total, value) => total + Math.log(value), 0) / positive.length);
}

export function normalizedSpeedRatio(pairs: Array<{ baselineMs: number; targetMs: number }>): number | null {
  return geometricMean(pairs
    .filter((pair) => pair.baselineMs > 0 && pair.targetMs > 0)
    .map((pair) => pair.baselineMs / pair.targetMs));
}

export function timingSummary(results: CheckResult[]): TimingSummary {
  const values = results
    .map((result) => result.durationMs)
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0)
    .sort((a, b) => a - b);
  if (values.length === 0) {
    return { medianMs: "unknown", minMs: "unknown", maxMs: "unknown", sampleCount: 0 };
  }
  const middle = Math.floor(values.length / 2);
  const median = values.length % 2 === 0
    ? ((values[middle - 1] ?? 0) + (values[middle] ?? 0)) / 2
    : values[middle] ?? "unknown";
  return {
    medianMs: median,
    minMs: values[0] ?? "unknown",
    maxMs: values[values.length - 1] ?? "unknown",
    sampleCount: values.length
  };
}

function baselineFor(result: CheckResult, all: CheckResult[], targetId: string): CheckResult | undefined {
  return all.find((candidate) =>
    candidate.id === result.id &&
    candidate.iteration === result.iteration &&
    candidate.targetId === targetId
  );
}

function validBaseline(status: Status): boolean {
  return status === "pass" || status === "partial";
}

function emptyCategory(suite: SuiteId, targetId: string, targetLabel: string, reference: boolean): CategoryScore {
  return {
    suite,
    targetId,
    targetLabel,
    reference,
    score: null,
    passed: 0,
    partial: 0,
    failed: 0,
    excluded: 0,
    unknown: 0,
    total: 0,
    gate: "unknown"
  };
}

export function scoreRun(result: BenchmarkResult): {
  categories: CategoryScore[];
  exclusions: BenchmarkResult["exclusions"];
} {
  const categories: CategoryScore[] = [];
  const exclusions: BenchmarkResult["exclusions"] = [];
  for (const target of result.targets) {
    for (const suite of SUITES) {
      const category = emptyCategory(suite, target.id, target.label, target.kind === "native");
      const targetResults = result.checks.filter((check) => check.targetId === target.id && check.suite === suite);
      category.total = targetResults.length;
      const points: number[] = [];
      const speedPairs: Array<{ baselineMs: number; targetMs: number }> = [];
      for (const check of targetResults) {
        const definition = definitionById(check.id);
        if (!definition.scored || !check.scored) {
          category.excluded += 1;
          exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: "Check is reported but not scored" });
          continue;
        }
        if (check.status === "unknown" || check.status === "not-applicable") {
          category.unknown += 1;
          exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: check.reason ?? "Measurement unavailable" });
          continue;
        }
        if (check.status === "challenge") {
          category.excluded += 1;
          exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: "Challenge reported separately" });
          continue;
        }
        let baseline: CheckResult | undefined;
        if (target.kind !== "native") {
          const nativeId = result.targets.find((candidate) =>
            candidate.kind === "native" && candidate.baselineFor === target.id
          )?.id;
          baseline = nativeId ? baselineFor(check, result.checks, nativeId) : undefined;
          if (baseline && !validBaseline(baseline.status)) {
            category.excluded += 1;
            exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: `Native baseline was ${baseline.status}` });
            continue;
          }
          if (!baseline && !check.expectation) {
            category.excluded += 1;
            exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: "No valid native baseline or fixture expectation" });
            continue;
          }
        }
        const value = STATUS_POINTS[check.status];
        if (value === undefined) {
          category.excluded += 1;
          exclusions.push({ checkId: check.id, targetId: target.id, iteration: check.iteration, reason: `Status ${check.status} is excluded` });
          continue;
        }
        points.push(value);
        if (check.status === "pass") category.passed += 1;
        else if (check.status === "partial") category.partial += 1;
        else category.failed += 1;
        // resources has no in-page timing, its duration is harness wall time
        if (suite === "performance" && check.id !== "performance-resources" && baseline && typeof baseline.durationMs === "number" && typeof check.durationMs === "number") {
          speedPairs.push({ baselineMs: baseline.durationMs, targetMs: check.durationMs });
        }
      }
      const mean = arithmeticMean(points);
      category.score = mean === null ? null : Math.round(mean * 10000) / 100;
      category.timing = timingSummary(targetResults);
      category.speedRatio = suite === "performance" ? normalizedSpeedRatio(speedPairs) : null;
      const incomplete = category.unknown > 0 || (suite === "security" && category.excluded > 0);
      category.gate = category.failed > 0 ? "fail" : incomplete || category.score === null ? "unknown" : "pass";
      categories.push(category);
    }
  }
  return { categories, exclusions };
}

export function securityGate(categories: CategoryScore[]): "pass" | "fail" | "unknown" {
  const security = categories.filter((category) => category.suite === "security" && !category.reference);
  if (security.some((category) => category.gate === "fail")) return "fail";
  if (security.length > 0 && security.every((category) =>
    category.gate === "pass" && category.unknown === 0 && category.excluded === 0
  )) return "pass";
  return "unknown";
}

export const COMPOSITE_FORMULA = "sum(weight * categoryScore) / sum(weight)";
export const COMPOSITE_NORMALIZATION = "Weights are normalized by their sum. Category scores use the 0 to 100 scale. Every configured input needs a numeric score and passing security evidence.";

export function compositeRun(result: BenchmarkResult): CompositeResult | null {
  const configured = result.config.composite;
  if (!configured) return null;
  const entries = Object.entries(configured.weights) as Array<[SuiteId, number]>;
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) return null;
  const targets: CompositeTargetResult[] = result.targets.filter((target) => target.kind !== "native").map((target) => {
    const categories = result.categories.filter((category) => category.targetId === target.id);
    const gate = securityGate(categories);
    const inputs = entries.map(([suite, weight]) => ({
      suite,
      weight,
      normalizedWeight: weight / total,
      score: categories.find((category) => category.suite === suite)?.score ?? null
    }));
    let score: number | null = null;
    let reason: string | undefined;
    if (gate === "fail") reason = "Security gate failed, so the composite is withheld";
    else if (gate === "unknown") reason = "Security evidence is incomplete, so the composite is withheld";
    else if (inputs.some((input) => input.score === null)) reason = "Every configured suite needs a numeric category score";
    else score = Math.round(inputs.reduce((sum, input) => sum + input.weight * (input.score as number), 0) / total * 100) / 100;
    return {
      targetId: target.id,
      targetLabel: target.label,
      score,
      gate: gate !== "pass" ? gate : score === null ? "unknown" : "pass",
      securityGate: gate,
      inputs,
      ...(reason ? { reason } : {})
    };
  });
  return {
    formula: COMPOSITE_FORMULA,
    normalization: COMPOSITE_NORMALIZATION,
    weights: { ...configured.weights },
    targets
  };
}
