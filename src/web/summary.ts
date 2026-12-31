import type { EngineIdentification } from "../core/identification/index.js";
import { suiteLabels } from "../core/registry.js";
import { redactValue } from "../core/reports.js";
import type { BenchmarkResult, CheckResult } from "../core/types.js";

const KEY = "axolotl.leaderboard.v1";
const KEEP = 10;

export interface ScoreEntry {
  score: number;
  preset: "quick" | "full";
  browser: string;
  at: string;
}

interface BrowserHints {
  userAgent: string;
  maxTouchPoints?: number;
  brave?: unknown;
}

/** Average of the suite scores that could be measured. */
export function overallScore(result: Pick<BenchmarkResult, "categories">): number | null {
  const scores = result.categories.flatMap((category) => category.total > 0 && category.score !== null ? [category.score] : []);
  return scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null;
}

export function describeBrowser(hints: BrowserHints): { browser: string; os: string } {
  const ua = hints.userAgent;
  const browser = /Edg(A|iOS)?\//.test(ua) ? "Edge"
    : /OPR\/|OPiOS/.test(ua) ? "Opera"
    : /SamsungBrowser/.test(ua) ? "Samsung Internet"
    : /Firefox\/|FxiOS/.test(ua) ? "Firefox"
    : hints.brave ? "Brave"
    : /Chrome\/|CriOS/.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "an unknown browser";
  // iPadOS pretends to be a Mac; touch support gives it away.
  const os = /iPhone|iPod/.test(ua) ? "iOS"
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && (hints.maxTouchPoints ?? 0) > 1) ? "iPadOS"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows"
    : /CrOS/.test(ua) ? "ChromeOS"
    : /Mac OS X/.test(ua) ? "macOS"
    : /Linux/.test(ua) ? "Linux"
    : "an unknown system";
  return { browser, os };
}

/** Plain-language guess. It never claims certainty: a proxy can fake all of this. */
export function verdict({ browser, os }: { browser: string; os: string }, identification?: EngineIdentification, failed = 0): string {
  const where = `${browser} on ${os}`;
  if (!identification) return `This looks like ${where}. Proxy detection was unavailable.`;
  if (identification.engine !== "unknown") {
    return `This looks like the ${identification.engine} proxy running in ${where}.`;
  }
  if (identification.candidates.length > 0) return `This looks like ${where}, with some signs of a proxy.`;
  if (failed > 0) return `This looks like ${where}, but ${failed} ${failed === 1 ? "check" : "checks"} failed. No known proxy engine detected.`;
  return `This looks like a normal ${where}. No known proxy engine detected.`;
}

/** How many distinct checks produced an answer. A score built on a few of them is not a full score. */
export function coverage(checks: Pick<CheckResult, "id" | "status">[]): { measured: number; total: number; partial: boolean } {
  const seen = new Map<string, boolean>();
  for (const check of checks) {
    if (check.status === "not-applicable") continue;
    seen.set(check.id, (seen.get(check.id) ?? false) || check.status !== "unknown");
  }
  const measured = [...seen.values()].filter(Boolean).length;
  return { measured, total: seen.size, partial: measured * 2 < seen.size };
}

// "challenge" is not here: it is the right answer for the controlled challenge check.
const FAILED = new Set(["fail", "partial", "dnf", "boot-fail"]);
const UNMEASURED = new Set(["unknown", "not-applicable"]);

export function failedCount(checks: Pick<CheckResult, "id" | "status">[]): number {
  return new Set(checks.filter((check) => FAILED.has(check.status)).map((check) => check.id)).size;
}

/** One readable JSON file: what ran, what passed, what did not, and our best guess about where. */
export function buildSummary(result: BenchmarkResult, hints: BrowserHints): unknown {
  const environment = describeBrowser(hints);
  const identification = result.metadata.identifications?.current;
  const row = (check: CheckResult) => ({
    id: check.id,
    suite: check.suite,
    title: check.title,
    iteration: check.iteration,
    status: check.status,
    durationMs: check.durationMs,
    ...(check.reason ? { reason: check.reason } : {})
  });
  const count = (status: string) => result.checks.filter((check) => check.status === status).length;
  return redactValue({
    schema: "axolotl.summary.v1",
    runId: result.runId,
    variant: result.label,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    durationMs: Date.parse(result.finishedAt) - Date.parse(result.startedAt),
    commit: result.metadata.repositoryCommit,
    score: overallScore(result),
    coverage: coverage(result.checks),
    verdict: verdict(environment, identification, failedCount(result.checks)),
    ranOn: {
      host: result.metadata.host,
      browserGuess: environment.browser,
      osGuess: environment.os,
      userAgent: hints.userAgent,
      note: "Guesses from what the browser reports about itself. A proxy can fake them."
    },
    detection: identification ?? null,
    totals: {
      checks: result.checks.length,
      pass: count("pass"),
      failed: result.checks.filter((check) => FAILED.has(check.status)).length,
      challenged: count("challenge"),
      notMeasured: result.checks.filter((check) => UNMEASURED.has(check.status)).length
    },
    suites: result.categories.filter((category) => category.total > 0).map((category) => ({
      suite: category.suite,
      name: suiteLabels()[category.suite],
      score: category.score,
      coverage: coverage(result.checks.filter((check) => check.suite === category.suite)),
      gate: category.gate,
      passed: category.passed,
      partial: category.partial,
      failed: category.failed,
      notMeasured: category.unknown
    })),
    failures: result.checks.filter((check) => FAILED.has(check.status)).map(row),
    notMeasured: result.checks.filter((check) => UNMEASURED.has(check.status)).map(row),
    challenged: result.checks.filter((check) => check.status === "challenge").map(row),
    checks: result.checks.map(row)
  });
}

function valid(entry: unknown): entry is ScoreEntry {
  const value = entry as Partial<ScoreEntry> | null;
  return typeof value?.score === "number" && (value.preset === "quick" || value.preset === "full") &&
    typeof value.browser === "string" && typeof value.at === "string";
}

export function loadScores(storage?: Storage): ScoreEntry[] {
  try {
    const parsed: unknown = JSON.parse((storage ?? window.localStorage).getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(valid) : [];
  } catch {
    return [];
  }
}

export function addScore(entry: ScoreEntry, storage?: Storage): void {
  const all = [...loadScores(storage), entry].sort((a, b) => b.score - a.score || b.at.localeCompare(a.at));
  const kept = (["quick", "full"] as const).flatMap((preset) => all.filter((item) => item.preset === preset).slice(0, KEEP));
  (storage ?? window.localStorage).setItem(KEY, JSON.stringify(kept));
}

export function clearScores(storage?: Storage): void {
  (storage ?? window.localStorage).removeItem(KEY);
}
