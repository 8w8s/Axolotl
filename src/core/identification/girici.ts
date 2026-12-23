import { addSignal, bodiesOf, candidate, headersOf, hasGlobal, hasProperty, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const URL_MARKERS = [
  ["/_g/r/", 50],
  ["/_g/sw.js", 40],
  ["/_g/boot.js", 20],
  ["/_g/client.", 45],
  ["/_g/worker.", 40]
] as const;

const BODY_MARKERS = [
  ["javascript:__g$.J(", 60],
  ["globalThis.__g$", 55],
  ["__g$.W(", 45],
  ["__g$.ev", 40],
  ["__g$.N(", 40],
  ["__g$.L(", 40]
] as const;

const PLAIN_URL = /\/~\/https?\/[^/]+/i;
const SEALED_URL = /\/~\/x\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

export const giriciDetector: EngineDetector = {
  engine: "girici",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    addSignal(signals, "tab", "Girici helper global", 45, hasGlobal(evidence, "__g$"));
    const helper = Object.keys(evidence.properties ?? {}).some((name) =>
      /^__g\$\.[A-Z]$/.test(name) && hasProperty(evidence, name)
    );
    addSignal(signals, "tab", "Girici helper methods", 35, helper);
    const urls = urlsOf(evidence);
    addSignal(signals, "url", "Girici plain proxy URL", 55, urls.some((url) => PLAIN_URL.test(url)));
    addSignal(signals, "url", "Girici sealed proxy URL", 55, urls.some((url) => SEALED_URL.test(url)));
    for (const [marker, weight] of URL_MARKERS) {
      addSignal(signals, "url", `URL ${marker}`, weight, urls.some((url) => url.includes(marker)));
    }
    const headers = headersOf(evidence);
    addSignal(
      signals,
      "http",
      "Girici relay headers",
      75,
      Object.keys(headers).some((name) => name.startsWith("x-girici-"))
    );
    const bodies = bodiesOf(evidence);
    addSignal(signals, "dom", "raw Girici client configuration", 80, /data-girici\s*=/.test(bodies));
    addSignal(signals, "dom", "Girici client attribute", 35, (evidence.attributes ?? []).includes("data-girici"));
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("girici", signals);
  }
};
