import { suiteLabels } from "./registry.js";
import type { BenchmarkResult, CheckResult } from "./types.js";

const SENSITIVE_KEYS = new Set([
  "authorization",
  "auth",
  "proxy_authorization",
  "cookie",
  "set_cookie",
  "token",
  "tokens",
  "access_token",
  "refresh_token",
  "secret",
  "secrets",
  "client_secret",
  "x_api_key",
  "password",
  "passwd",
  "credential",
  "credentials",
  "api_key",
  "apikey"
]);

export const REDACTED = "[redacted]";

function sensitiveKey(key: string): boolean {
  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return SENSITIVE_KEYS.has(normalized) || normalized.endsWith("_token") || normalized.endsWith("_password");
}

export function redactValue(value: unknown, key = ""): unknown {
  if (sensitiveKey(key)) return REDACTED;
  if (typeof value === "string") {
    return value
      .replace(/(bearer\s+)[a-z0-9._~+/=-]+/gi, `$1${REDACTED}`)
      .replace(/((?:cookie|set-cookie|authorization|proxy-authorization)\s*[:=]\s*)[^\r\n]*/gi, `$1${REDACTED}`)
      .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+):([^\s/@]+)@/gi, `$1${REDACTED}:${REDACTED}@`)
      .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s/@:]+)@/gi, `$1${REDACTED}@`)
      .replace(/([?&](?:access[_-]?token|refresh[_-]?token|token|api[_-]?key|apikey|password|passwd|secret|client[_-]?secret)=)[^&#\s]*/gi, `$1${REDACTED}`);
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (typeof value === "object" && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      output[childKey] = redactValue(childValue, childKey);
    }
    return output;
  }
  return value;
}

function csvCell(value: unknown): string {
  const redacted = redactValue(value);
  let text = typeof redacted === "string" ? redacted : JSON.stringify(redacted) ?? "";
  if (typeof value === "string" && /^\s*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function resultRow(result: BenchmarkResult, check: CheckResult): Record<string, unknown> {
  const identification = result.metadata.identifications?.[check.targetId];
  return {
    run_id: result.runId,
    config_hash: result.configHash,
    check_id: check.id,
    suite: check.suite,
    target_id: check.targetId,
    target: check.targetLabel,
    identified_engine: identification?.engine ?? null,
    identification_confidence: identification?.confidence ?? null,
    identification_reason: identification?.reason ?? null,
    identification_candidates: identification?.candidates ?? [],
    iteration: check.iteration,
    status: check.status,
    duration_ms: check.durationMs,
    expectation: check.expectation,
    actual: check.actual,
    reason: check.reason,
    unknown_reasons: check.unknownReasons,
    metrics: check.metrics
  };
}

export function resultsCsv(result: BenchmarkResult): string {
  const columns = [
    "run_id", "config_hash", "check_id", "suite", "target_id", "target", "identified_engine",
    "identification_confidence", "identification_reason", "identification_candidates", "iteration",
    "status", "duration_ms", "expectation", "actual", "reason", "unknown_reasons", "metrics"
  ];
  const rows = result.checks.map((check) => resultRow(result, check));
  return [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\n") + "\n";
}

export function runsJsonl(result: BenchmarkResult): string {
  return result.checks.map((check) => JSON.stringify(redactValue(resultRow(result, check)))).join("\n") + (result.checks.length > 0 ? "\n" : "");
}

function markdownValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "none";
  const redacted = redactValue(value);
  const text = typeof redacted === "string" ? redacted : JSON.stringify(redacted) ?? "";
  return text.replace(/\|/g, "\\|").replace(/\n/g, " ").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function resultsMarkdown(result: BenchmarkResult): string {
  const lines: string[] = [
    "# Axolotl results",
    "",
    `Run: ${markdownValue(result.runId)}`,
    `Label: ${markdownValue(result.label)}`,
    `Mode: ${result.mode}`,
    `Started: ${result.startedAt}`,
    `Finished: ${result.finishedAt}`,
    `Configuration SHA-256: ${result.configHash}`,
    `Repository commit: ${result.metadata.repositoryCommit || "unknown"}`,
    "",
    result.composite
      ? "Native targets are reference baselines, not ranked proxy winners. The optional composite is published with its inputs and security gate."
      : "Native targets are reference baselines, not ranked proxy winners. No composite score is produced.",
    "",
    "## Category results",
    "",
    "| Suite | Target | Reference | Score | Pass | Partial | Fail | Excluded | Unknown | Gate |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"
  ];
  for (const category of result.categories) {
    lines.push(`| ${suiteLabels()[category.suite]} | ${markdownValue(category.targetLabel)} | ${category.reference ? "yes" : "no"} | ${category.score ?? "unknown"} | ${category.passed} | ${category.partial} | ${category.failed} | ${category.excluded} | ${category.unknown} | ${category.gate} |`);
  }
  if (result.composite) {
    lines.push("", "## Optional composite", "");
    lines.push(`Formula: \`${result.composite.formula}\``);
    lines.push(`Normalization: ${result.composite.normalization}`);
    lines.push(`Weights: \`${JSON.stringify(result.composite.weights)}\``);
    for (const target of result.composite.targets) {
      lines.push("", `Target: ${markdownValue(target.targetLabel)}`, "");
      lines.push(`Score: ${target.score ?? "unknown"}. Gate: ${target.gate}. Security gate: ${target.securityGate}.`);
      if (target.reason) lines.push(`Reason: ${markdownValue(target.reason)}`);
      lines.push("", "| Suite | Score | Weight | Normalized weight |", "| --- | --- | --- | --- |");
      for (const input of target.inputs) {
        lines.push(`| ${input.suite} | ${input.score ?? "unknown"} | ${input.weight} | ${input.normalizedWeight} |`);
      }
    }
  }
  lines.push("", "## Timing and spread", "");
  for (const category of result.categories) {
    if (!category.timing) continue;
    lines.push(`- ${suiteLabels()[category.suite]} / ${markdownValue(category.targetLabel)}: median ${category.timing.medianMs} ms, range ${category.timing.minMs} to ${category.timing.maxMs} ms, samples ${category.timing.sampleCount}`);
    if (category.speedRatio !== undefined && category.speedRatio !== null) {
      lines.push(`  Normalized speed ratio: ${category.speedRatio}. Values above 1 are faster than the paired baseline.`);
    }
  }
  lines.push("", "## Raw checks", "");
  lines.push("| Check | Suite | Target | Iteration | Status | Duration ms | Actual | Reason |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const check of result.checks) {
    lines.push(`| ${check.id} | ${check.suite} | ${markdownValue(check.targetLabel)} | ${check.iteration} | ${check.status} | ${check.durationMs} | ${markdownValue(check.actual)} | ${markdownValue(check.reason)} |`);
  }
  lines.push("", "## Exclusions and unknowns", "");
  if (result.exclusions.length === 0) lines.push("None");
  for (const exclusion of result.exclusions) {
    lines.push(`- ${exclusion.checkId} / ${exclusion.targetId} / iteration ${exclusion.iteration}: ${exclusion.reason}`);
  }
  lines.push("", "## Run order", "");
  for (const order of result.runOrder) {
    lines.push(`- Iteration ${order.iteration}, run seed ${order.seed}: targets ${order.targetIds.join(", ")}`);
    for (const target of order.targetRuns) {
      lines.push(`  Target ${target.targetId}, rotation seed ${target.seed}: ${target.checkIds.join(", ")}`);
    }
  }
  const identifications = Object.entries(result.metadata.identifications ?? {});
  if (identifications.length > 0) {
    lines.push(
      "",
      "## Engine identification",
      "",
      "| Target | Inferred engine | Confidence | Candidates | Supporting signals | Reason |",
      "| --- | --- | --- | --- | --- | --- |"
    );
    for (const [targetId, identification] of identifications) {
      const targetLabel = result.targets.find((target) => target.id === targetId)?.label ?? targetId;
      const top = identification.candidates[0];
      const candidates = identification.candidates
        .map((candidate) => `${candidate.engine} (${candidate.score})`)
        .join(", ");
      const signals = top?.signals
        .map((signal) => `${signal.channel}: ${signal.name}`)
        .join("; ") ?? "";
      lines.push(`| ${markdownValue(targetLabel)} | ${identification.engine} | ${identification.confidence} | ${markdownValue(candidates)} | ${markdownValue(signals)} | ${markdownValue(identification.reason)} |`);
    }
  }
  lines.push("", "## Metadata", "", "```json", JSON.stringify(redactValue(result.metadata), null, 2), "```", "");
  return lines.join("\n");
}

export interface ReportFiles {
  "results.json": string;
  "runs.jsonl": string;
  "results.csv": string;
  "results.md": string;
}

export function createReports(result: BenchmarkResult): ReportFiles {
  return {
    "results.json": JSON.stringify(redactValue(result), null, 2) + "\n",
    "runs.jsonl": runsJsonl(result),
    "results.csv": resultsCsv(result),
    "results.md": resultsMarkdown(result)
  };
}
