import { addSignal, bodiesOf, candidate, hasGlobal, hasProperty, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const GLOBALS = [
  ["$s$j", 30],
  ["$s$L", 30],
  ["$s$N", 30],
  ["$P$s", 25],
  ["stompError", 35]
] as const;

const URL_MARKERS = [
  ["injectDocument.js", 40],
  ["injectDocumentFull.js", 40],
  ["injectWorker.js", 40],
  ["injectWorkerFull.js", 40],
  ["rewriterLib.js", 40],
  ["controllerFrame.html", 35],
  ["core.wasm", 20]
] as const;

const BODY_MARKERS = [
  ["0..$s$j", 60],
  ["$s$L", 30],
  ["$s$N", 30],
  ["stompError", 35]
] as const;

const STOMP_ROUTE = /\/stomp\/(?:[\w-]+\/)?(?:html(?::[\w-]+)?|js:[^/]+|css|binary(?::[\w-]+)?|xhr|refused|refusedsource)(?:;[^/]+)?\//;

export const stompDetector: EngineDetector = {
  engine: "stomp",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    for (const [name, weight] of GLOBALS) {
      addSignal(signals, "tab", `global ${name}`, weight, hasGlobal(evidence, name));
    }
    addSignal(signals, "tab", "Number prototype access API", 45, hasProperty(evidence, "Number.prototype.$s$j"));
    const urls = urlsOf(evidence);
    addSignal(signals, "url", "default STomp route grammar", 45, urls.some((url) => STOMP_ROUTE.test(url)));
    addSignal(signals, "url", "default STomp scope", 25, urls.some((url) => url.includes("/stomp/")));
    for (const [marker, weight] of URL_MARKERS) {
      addSignal(signals, "url", `URL ${marker}`, weight, urls.some((url) => url.includes(marker)));
    }
    const bodies = bodiesOf(evidence);
    const attributeMarker = /s_o:(?:href|src)\s*=/.test(bodies) ||
      (evidence.attributes ?? []).some((name) => name.startsWith("s_o:"));
    addSignal(signals, "dom", "default STomp attribute marker", 55, attributeMarker);
    addSignal(signals, "dom", "STomp bundle client attribute", 35, /data-c\s*=/.test(bodies) || (evidence.attributes ?? []).includes("data-c"));
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("stomp", signals);
  }
};
