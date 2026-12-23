import { describe, expect, it } from "vitest";
import type { CompositeResult } from "../src/core/types.js";
import { loadStoredResult, saveStoredResult } from "../src/web/storage.js";
import { testResult } from "./helpers.js";

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

describe("hosted result storage", () => {
  it("restores a result with an optional composite", () => {
    const composite: CompositeResult = {
      formula: "sum(weight * categoryScore) / sum(weight)",
      normalization: "Weights are divided by their sum",
      weights: { fidelity: 1 },
      targets: [{
        targetId: "current",
        targetLabel: "current browsing context",
        score: 100,
        gate: "pass",
        securityGate: "pass",
        inputs: [{ suite: "fidelity", score: 100, weight: 1, normalizedWeight: 1 }]
      }]
    };
    const storage = new MemoryStorage();
    saveStoredResult(testResult({ mode: "hosted", composite }), storage);

    expect(loadStoredResult(storage)?.composite).toEqual(composite);
  });

  it("restores results saved before identification metadata existed", () => {
    const storage = new MemoryStorage();
    const legacy = JSON.parse(JSON.stringify(testResult({ mode: "hosted" }))) as Record<string, unknown>;
    const metadata = legacy.metadata as Record<string, unknown>;
    delete metadata.identifications;
    storage.setItem("axolotl.results.v1", JSON.stringify(legacy));
    expect(loadStoredResult(storage)?.runId).toBe("run-test");
  });
});
