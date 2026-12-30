import type { EngineIdentification } from "../core/identification/index.js";
import type { BenchmarkResult } from "../core/types.js";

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
export function verdict({ browser, os }: { browser: string; os: string }, identification?: EngineIdentification): string {
  const where = `${browser} on ${os}`;
  if (!identification) return `This looks like ${where}. Proxy detection was unavailable.`;
  if (identification.engine !== "unknown") {
    return `This looks like the ${identification.engine} proxy running in ${where}.`;
  }
  if (identification.candidates.length > 0) return `This looks like ${where}, with some signs of a proxy.`;
  return `This looks like a normal ${where}. No proxy detected.`;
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
