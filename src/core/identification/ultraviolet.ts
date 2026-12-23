import { addSignal, bodiesOf, candidate, hasGlobal, hasProperty, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const GLOBALS = [
  ["__uv", 45],
  ["__uv$", 40],
  ["__uv$config", 45],
  ["__uv$cookies", 35],
  ["__uvHook", 40],
  ["Ultraviolet", 35],
  ["UVClient", 35]
] as const;

const URL_MARKERS = [
  ["/service/", 25],
  ["/uv.bundle.js", 45],
  ["/uv.handler.js", 45],
  ["/uv.client.js", 40],
  ["/uv.config.js", 40],
  ["/uv.sw.js", 45]
] as const;

const BODY_MARKERS = [
  ["__uv.$get(", 60],
  ["__uv.js.rewrite(", 60],
  ["__uv.$wrap(", 45],
  ["__uv.rewriteImport(", 45],
  ["__uv.rewriteUrl(", 40],
  ["__uv.sourceUrl(", 40],
  ["__uv$string", 45],
  ["__uv$function", 45],
  ["__uv$setSource", 40],
  ["__uv$source", 35],
  ["__uv$location", 35],
  ["__uv$eval", 35],
  ["__uv$parent", 30],
  ["__uv$top", 30],
  ["baremuxinit", 35]
] as const;

export const ultravioletDetector: EngineDetector = {
  engine: "ultraviolet",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    for (const [name, weight] of GLOBALS) {
      addSignal(signals, "tab", `global ${name}`, weight, hasGlobal(evidence, name));
    }
    const wrapped = Object.keys(evidence.properties ?? {}).some((name) =>
      /^(?:fetch|eval|open)\.__uv\$(?:string|function)$/.test(name) && hasProperty(evidence, name)
    );
    addSignal(signals, "tab", "wrapped function source properties", 60, wrapped);
    const urls = urlsOf(evidence);
    for (const [marker, weight] of URL_MARKERS) {
      addSignal(signals, "url", `URL ${marker}`, weight, urls.some((url) => url.includes(marker)));
    }
    const bodies = bodiesOf(evidence);
    const scriptAttribute = bodies.includes('__uv-script="1"') || bodies.includes("__uv-script='1'") ||
      (evidence.attributes ?? []).includes("__uv-script");
    addSignal(signals, "dom", "UltraViolet script attribute", 75, scriptAttribute);
    const attributeMarker = bodies.includes("__uv-attr-href") || bodies.includes("__uv-attr-src") ||
      (evidence.attributes ?? []).some((name) => name.startsWith("__uv-attr-"));
    addSignal(signals, "dom", "UltraViolet rewritten attribute", 55, attributeMarker);
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("ultraviolet", signals);
  }
};
