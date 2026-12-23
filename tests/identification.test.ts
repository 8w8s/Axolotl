import { describe, expect, it } from "vitest";
import {
  ENGINE_DETECTORS,
  ENGINE_IDS,
  collectBrowserEvidence,
  identifyEngine
} from "../src/core/identification/index.js";
import type { EngineId, IdentificationEvidence } from "../src/core/identification/index.js";

const SCRAMJET_HTML = [
  '<script src="/scramjet/scramjet.js"></script>',
  '<script src="/~/sj/scramjet.wasm.js"></script>',
  '<script src="/controller/controller.inject.js"></script>'
].join("");

const POSITIVE_CASES: Array<[EngineId, IdentificationEvidence]> = [
  ["scramjet", { bodies: { html: '<script scramjet-injected="true"></script>' } }],
  ["zeolite", { globals: { __ZL: true, __zlAnc: true }, symbols: { __zlLocation: true } }],
  ["zeolite", { bodies: { html: '<script>window.__ZL={"site":"abc123"}</script>' } }],
  ["ultraviolet", { bodies: { html: '<script __uv-script="1"></script>' } }],
  ["dynamo", { symbols: { dynamo: true } }],
  ["dynamo", { bodies: { javascript: "$dy$loc$.href; $dy$top.document;" } }],
  ["stomp", {
    properties: { "Number.prototype.$s$j": true },
    bodies: { javascript: "0..$s$j.get(location)" },
    resourceUrls: ["https://proxy.invalid/stomp/abc/html/https$3a$2f$2fexample.com"]
  }],
  ["hammerhead", { bodies: { javascript: "/*hammerhead|script|start*/" } }],
  ["hammerhead", { bodies: { stylesheet: "img[src-hammerhead-stored-value='123.png']{}" } }],
  ["hammerhead", { attributes: ["src-hammerhead-stored-value"] }],
  ["girici", { headers: { "X-Girici-Relay": "1" } }]
];

describe("engine identification", () => {
  it("covers every requested engine", () => {
    expect(ENGINE_DETECTORS.map((detector) => detector.engine)).toEqual(ENGINE_IDS);
  });

  it.each(POSITIVE_CASES)("identifies %s from observable evidence", (engine, evidence) => {
    const result = identifyEngine(evidence);
    expect(result.engine).toBe(engine);
    expect(result.confidence).toBeGreaterThan(0);
    expect(result.candidates[0]?.engine).toBe(engine);
    expect(result.candidates[0]?.signals.length).toBeGreaterThan(0);
  });

  it("returns unknown for empty and weak evidence", () => {
    const cases: IdentificationEvidence[] = [
      {},
      { resourceUrls: ["https://proxy.invalid/service/example"] },
      { globals: { $s$j: true } },
      { bodies: { javascript: '$scramjet$rewrite("location.href")' } },
      { resourceUrls: ["https://proxy.invalid/_g/boot.js"] },
      { resourceUrls: [
        "https://proxy.invalid/task.js",
        "https://proxy.invalid/messaging",
        "https://proxy.invalid/transport-worker.js"
      ] }
    ];
    for (const evidence of cases) expect(identifyEngine(evidence).engine).toBe("unknown");
  });

  it("returns unknown with candidates when strong evidence is ambiguous", () => {
    const result = identifyEngine({
      bodies: { html: `${SCRAMJET_HTML}<div data-dy="{}"></div>` },
      symbols: { dynamo: true }
    });
    expect(result.engine).toBe("unknown");
    expect(result.confidence).toBe(0);
    expect(result.candidates.map((candidate) => candidate.engine)).toEqual(["dynamo", "scramjet"]);
    expect(result.reason).toContain("ambiguous");
  });

  it("recognizes UltraViolet markers on every collected wrapped function", () => {
    const result = identifyEngine({ properties: { "eval.__uv$string": true } });
    expect(result.engine).toBe("ultraviolet");
  });

  it("distinguishes ScramJet body markers from resource URL observations", () => {
    const fromBody = identifyEngine({ bodies: { html: SCRAMJET_HTML } });
    expect(fromBody.engine).toBe("scramjet");
    expect(fromBody.candidates[0]?.signals).toContainEqual({
      channel: "script",
      name: "raw body /scramjet/scramjet.js",
      weight: 40
    });
    const fromUrls = identifyEngine({ resourceUrls: [
      "https://proxy.invalid/scramjet/scramjet.js",
      "https://proxy.invalid/~/sj/scramjet.wasm.js",
      "https://proxy.invalid/controller/controller.inject.js"
    ] });
    expect(fromUrls.engine).toBe("scramjet");
    expect(fromUrls.candidates[0]?.signals).toContainEqual({
      channel: "url",
      name: "URL /scramjet/scramjet.js",
      weight: 40
    });
  });

  it("identifies real ScramJet rewritten JavaScript", () => {
    const result = identifyEngine({
      bodies: {
        javascript: ';$scramjet$wrap(location).href; ;$scramjet$wrap(top).document; eval($scramjet$rewrite("location.href"));'
      }
    });
    expect(result.engine).toBe("scramjet");
  });

  it("identifies real UltraViolet rewritten JavaScript", () => {
    const result = identifyEngine({
      bodies: {
        javascript: '__uv.$get(location).href; __uv.$get(top).document; eval(__uv.js.rewrite("location.href"));'
      }
    });
    expect(result.engine).toBe("ultraviolet");
  });

  it("identifies UltraViolet script attributes from the live DOM", () => {
    const result = identifyEngine({ attributes: ["__uv-script"] });
    expect(result.engine).toBe("ultraviolet");
  });

  it("does not treat one configurable STomp helper as proof", () => {
    const result = identifyEngine({ globals: { $s$j: true } });
    expect(result.engine).toBe("unknown");
    expect(result.candidates[0]?.engine).toBe("stomp");
  });

  it("reports collection limits without inventing a match", () => {
    const result = identifyEngine({ collectionErrors: ["Could not fetch the html identification fixture"] });
    expect(result.engine).toBe("unknown");
    expect(result.reason).toContain("Some evidence was unavailable");
  });

  it("identifies real STomp rewritten JavaScript without a second channel", () => {
    const result = identifyEngine({
      bodies: { javascript: 'x = 0..$s$j.get(location, "location").href; // why' }
    });
    expect(result.engine).toBe("stomp");
  });

  it("does not use browser storage as an identification signal", () => {
    const source = collectBrowserEvidence.toString();
    expect(source).not.toContain("localStorage");
    expect(source).not.toContain("sessionStorage");
  });
});
