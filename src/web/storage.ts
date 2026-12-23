import { redactValue } from "../core/reports.js";
import type { BenchmarkResult } from "../core/types.js";

export const STORAGE_KEY = "axolotl.results.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validResult(value: unknown): value is BenchmarkResult {
  if (!isRecord(value)) return false;
  return value.schemaVersion === "1.0.0" &&
    typeof value.runId === "string" &&
    typeof value.label === "string" &&
    value.mode === "hosted" &&
    (value.composite === null || isRecord(value.composite)) &&
    isRecord(value.config) &&
    isRecord(value.metadata) &&
    Array.isArray(value.targets) &&
    Array.isArray(value.checks) &&
    Array.isArray(value.categories) &&
    Array.isArray(value.runOrder) &&
    Array.isArray(value.exclusions);
}

export function loadStoredResult(storage?: Storage): BenchmarkResult | null {
  try {
    const raw = (storage ?? window.localStorage).getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return validResult(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredResult(result: BenchmarkResult, storage?: Storage): void {
  (storage ?? window.localStorage).setItem(STORAGE_KEY, JSON.stringify(redactValue(result)));
}

export function clearStoredResult(storage?: Storage): void {
  (storage ?? window.localStorage).removeItem(STORAGE_KEY);
}
