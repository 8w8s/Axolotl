import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfig, resolveTargets } from "../src/core/config.js";

const example = JSON.parse(readFileSync(new URL("../axolotl.config.example.json", import.meta.url), "utf8")) as Record<string, unknown>;

describe("configuration", () => {
  it("accepts the safe example with local fixtures only", () => {
    const config = parseConfig(example);
    expect(config.targets).toEqual([]);
    expect(config.externalTargets).toBe(false);
    expect(config.externalConsent).toBe(false);
    expect(config.iterations).toBe(3);
  });

  it("requires both consent switches for an external document", () => {
    expect(() => parseConfig({ ...example, targets: ["https://example.com"] })).toThrow(/externalTargets/);
    expect(() => parseConfig({ ...example, externalTargets: true, targets: ["https://example.com"] })).toThrow(/externalConsent/);
    const config = parseConfig({
      ...example,
      externalTargets: true,
      externalConsent: true,
      targets: ["https://example.com"]
    });
    expect(config.targets[0]?.url).toBe("https://example.com");
  });

  it("requires consent for an external proxy even with local fixtures", () => {
    expect(() => parseConfig({
      ...example,
      targets: [{ label: "proxy", proxyUrl: "http://proxy.example.com:8080" }]
    })).toThrow(/external targets and proxies/i);
  });

  it("allows a loopback target without external consent", () => {
    const config = parseConfig({ ...example, targets: ["http://127.0.0.1:8080"] });
    expect(config.targets[0]?.url).toBe("http://127.0.0.1:8080");
  });

  it("rejects invalid optional engine metadata", () => {
    expect(() => parseConfig({ ...example, engineLabel: 4 })).toThrow(/engineLabel/);
    expect(() => parseConfig({ ...example, engineVersion: "" })).toThrow(/engineVersion/);
  });

  it("requires a document URL when a baseline URL is set", () => {
    expect(() => parseConfig({
      ...example,
      targets: [{ label: "bad", baselineUrl: "http://127.0.0.1:8080" }]
    })).toThrow(/baselineUrl requires/);
  });

  it("keeps a consented hosted document on the current target", () => {
    const config = parseConfig({
      ...example,
      externalTargets: true,
      externalConsent: true,
      targets: ["https://example.com"]
    });
    expect(resolveTargets(config, "hosted")).toEqual([{
      id: "current",
      label: "current browsing context",
      kind: "current",
      url: "https://example.com",
      scope: "external"
    }]);
  });

  it("validates optional composite weights", () => {
    const config = parseConfig({
      ...example,
      composite: { weights: { fidelity: 2, performance: 1 } }
    });
    expect(config.composite).toEqual({ weights: { fidelity: 2, performance: 1 } });
    expect(() => parseConfig({ ...example, composite: { weights: { fidelity: -1 } } })).toThrow(/non-negative/);
    expect(() => parseConfig({ ...example, composite: { weights: { unknown: 1 } } })).toThrow(/unknown suite/);
    expect(() => parseConfig({ ...example, composite: { weights: { fidelity: 0 } } })).toThrow(/positive weight/);
    expect(() => parseConfig({ ...example, composite: { weights: [] } })).toThrow(/object/);
  });
});
