import { describe, expect, it } from "vitest";
import { testCheck, testResult } from "./helpers.js";
import { addScore, buildSummary, coverage, describeBrowser, loadScores, overallScore, verdict } from "../src/web/summary.js";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const edge = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0";

describe("run summary", () => {
  it("names the browser and system", () => {
    expect(describeBrowser({ userAgent: mac })).toEqual({ browser: "Safari", os: "macOS" });
    expect(describeBrowser({ userAgent: mac, maxTouchPoints: 5 }).os).toBe("iPadOS");
    expect(describeBrowser({ userAgent: edge })).toEqual({ browser: "Edge", os: "Windows" });
  });

  it("only says normal when there is no proxy signal", () => {
    const where = { browser: "Chrome", os: "macOS" };
    const base = { confidence: 0, reason: "" };
    expect(verdict(where, { ...base, engine: "unknown", candidates: [] })).toContain("normal Chrome on macOS");
    expect(verdict(where, { ...base, engine: "scramjet", candidates: [] })).toContain("scramjet proxy");
    expect(verdict(where)).not.toContain("normal");
    expect(verdict(where, { ...base, engine: "unknown", candidates: [] }, 2)).toContain("but 2 checks failed");
  });

  it("averages measured suites and keeps a ranked local board", () => {
    const category = (score: number | null) => ({ score, total: 1 }) as never;
    expect(overallScore({ categories: [category(100), category(null), category(50)] })).toBe(75);
    expect(overallScore({ categories: [] })).toBeNull();
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) } as Storage;
    for (let score = 0; score < 12; score += 1) addScore({ score, preset: "quick", browser: "x", at: "" }, storage);
    expect(loadScores(storage).map((entry) => entry.score)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
  });

  it("exports one summary with failures and gaps separated", () => {
    const summary = buildSummary(testResult({ checks: [
      testCheck(),
      testCheck({ id: "fidelity-wasm", status: "fail", reason: "Authorization: Bearer secret-value" }),
      testCheck({ id: "fidelity-websocket", status: "unknown" }),
      testCheck({ id: "reliability-classification", suite: "reliability", status: "challenge" })
    ] }), { userAgent: mac });
    expect(summary).toMatchObject({
      ranOn: { browserGuess: "Safari", osGuess: "macOS" },
      totals: { checks: 4, pass: 1, failed: 1, challenged: 1, notMeasured: 1 },
      failures: [{ id: "fidelity-wasm" }],
      notMeasured: [{ id: "fidelity-websocket" }]
    });
    expect(JSON.stringify(summary)).not.toContain("secret-value");
  });
});

it("calls a suite partial when most checks were not measured", () => {
  const checks = [
    { id: "a", status: "unknown" }, { id: "a", status: "pass" }, { id: "b", status: "unknown" },
    { id: "c", status: "unknown" }, { id: "d", status: "not-applicable" }
  ] as const;
  expect(coverage([...checks])).toEqual({ measured: 1, total: 3, partial: true });
});
