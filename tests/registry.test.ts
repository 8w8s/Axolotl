import { describe, expect, it } from "vitest";
import { CHECK_DEFINITIONS, definitionsForSuites, validateRegistry } from "../src/core/registry.js";
import { SUITES } from "../src/core/types.js";

describe("registry", () => {
  it("has valid unique definitions for every suite and mode", () => {
    expect(validateRegistry()).toEqual([]);
    expect(new Set(CHECK_DEFINITIONS.map((definition) => definition.id)).size).toBe(CHECK_DEFINITIONS.length);
    for (const suite of SUITES) {
      expect(definitionsForSuites([suite], "cli").length).toBeGreaterThan(0);
      expect(CHECK_DEFINITIONS.some((definition) => definition.suite === suite && definition.modes.includes("hosted"))).toBe(true);
    }
  });

  it("keeps unsupported procedures unavailable in hosted mode", () => {
    for (const id of ["fidelity-websocket", "fidelity-http-cookies", "fidelity-event-stream", "fidelity-download-upload", "fidelity-streams-range", "security-leak", "external-document"]) {
      const definition = CHECK_DEFINITIONS.find((candidate) => candidate.id === id);
      expect(definition?.modes).toEqual(["cli"]);
      expect(definition?.hostedLevel).toBe("unavailable");
      expect(definition?.hostedReason).toBeTruthy();
    }
  });
});
