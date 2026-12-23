import { describe, expect, it } from "vitest";
import { createReports, redactValue, resultsCsv, resultsMarkdown } from "../src/core/reports.js";
import { scoreRun } from "../src/core/scoring.js";
import { testCheck, testConfig, testResult } from "./helpers.js";

describe("reports", () => {
  it("redacts nested credentials and complete cookie headers", () => {
    const value = redactValue({
      headers: { Authorization: "Bearer secret", Cookie: "a=1; b=2" },
      nested: { token: "secret" },
      url: "https://user:pass@example.com"
    });
    expect(JSON.stringify(value)).not.toContain("secret");
    expect(JSON.stringify(value)).not.toContain("b=2");
    expect(JSON.stringify(value)).not.toContain("pass");
    expect(redactValue("Cookie: a=1; b=2")).toBe("Cookie: [redacted]");
  });

  it("redacts string values in JSON, JSONL, CSV, and Markdown", () => {
    const result = testResult({
      checks: [testCheck({ actual: "Bearer super-secret-value" })]
    });
    const scored = scoreRun(result);
    const complete = { ...result, categories: scored.categories, exclusions: scored.exclusions };
    const reports = createReports(complete);
    expect(Object.keys(reports).sort()).toEqual(["results.csv", "results.json", "results.md", "runs.jsonl"]);
    for (const content of Object.values(reports)) {
      expect(content).not.toContain("super-secret-value");
      expect(content).toContain("[redacted]");
    }
    expect(resultsCsv(complete)).toContain("Bearer [redacted]");
    expect(resultsMarkdown(complete)).toContain("Bearer [redacted]");
  });

  it("neutralizes spreadsheet formulas and escapes Markdown HTML", () => {
    const result = testResult({
      checks: [testCheck({ actual: "=2+3" }), testCheck({ id: "fidelity-fetch-xhr", procedure: "fetch-xhr", actual: "<img src=x>" })]
    });
    expect(resultsCsv(result)).toContain('"\'=2+3"');
    expect(resultsMarkdown(result)).toContain("&lt;img src=x&gt;");
    expect(resultsMarkdown(result)).not.toContain("<img src=x>");
  });

  it("redacts hyphenated and camelCase credential keys in every report format", () => {
    const result = testResult({
      checks: [testCheck({
        actual: {
          "X-Api-Key": "header-secret",
          "Api-Key": "api-secret",
          "Proxy-Authorization": "proxy-secret",
          "Set-Cookie": "cookie-secret",
          proxyAuthorization: "camel-proxy-secret",
          setCookie: "camel-cookie-secret"
        }
      })]
    });
    const reports = createReports(result);
    for (const content of Object.values(reports)) {
      for (const secret of ["header-secret", "api-secret", "proxy-secret", "cookie-secret", "camel-proxy-secret", "camel-cookie-secret"]) {
        expect(content).not.toContain(secret);
      }
      expect(content).toContain("[redacted]");
    }
  });

  it("redacts URL query credentials in every report format", () => {
    const url = "https://user:pass@example.com/?access_token=query-secret&next=1";
    const result = testResult({
      config: testConfig({
        targets: [{ label: "external", url }],
        externalTargets: true,
        externalConsent: true
      }),
      checks: [testCheck({ actual: url })]
    });
    const reports = createReports(result);
    for (const content of Object.values(reports)) {
      expect(content).not.toContain("query-secret");
      expect(content).not.toContain("user:pass");
      expect(content).toContain("[redacted]");
    }
    expect(redactValue("https://user@example.com")).toBe("https://[redacted]@example.com");
  });
});
