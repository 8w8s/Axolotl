import { addSignal, bodiesOf, candidate, hasGlobal, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const URL_MARKERS = [
  ["/hammerhead.js", 50],
  ["/task.js", 15],
  ["/iframe-task.js", 45],
  ["/messaging", 10],
  ["/transport-worker.js", 15],
  ["/worker-hammerhead.js", 50]
] as const;

const BODY_MARKERS = [
  ["/*hammerhead|script|processing-header-end*/", 45],
  ["/*hammerhead|script|end*/", 45],
  ["/*hammerhead|stylesheet|end*/", 35],
  ["__get$Loc", 35],
  ["__set$Loc", 35],
  ["__get$", 30],
  ["__set$", 30],
  ["__call$", 30],
  ["__proc$Script", 45],
  ["__proc$Html", 45],
  ["__get$Eval", 35],
  ["__get$PostMessage", 35],
  ["__get$ProxyUrl", 35],
  ["__swScopeHeaderValue", 40],
  ["__getWorkerSettings$", 40]
] as const;

export const hammerheadDetector: EngineDetector = {
  engine: "hammerhead",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    addSignal(signals, "tab", "Hammerhead runtime global", 65, hasGlobal(evidence, "%hammerhead%"));
    const urls = urlsOf(evidence);
    for (const [marker, weight] of URL_MARKERS) {
      addSignal(signals, "url", `URL ${marker}`, weight, urls.some((url) => url.includes(marker)));
    }
    const bodies = bodiesOf(evidence);
    addSignal(signals, "script", "Hammerhead script processing header", 85, bodies.includes("/*hammerhead|script|start*/"));
    addSignal(signals, "stylesheet", "Hammerhead stylesheet processing header", 80, bodies.includes("/*hammerhead|stylesheet|start*/"));
    for (const [marker, weight] of BODY_MARKERS) {
      const channel = marker.includes("stylesheet") ? "stylesheet" : "script";
      addSignal(signals, channel, `raw body ${marker}`, weight, bodies.includes(marker));
    }
    const shadowClass = (evidence.classNames ?? []).some((name) => name.includes("-hammerhead-shadow-ui")) ||
      bodies.includes("-hammerhead-shadow-ui");
    addSignal(signals, "dom", "Hammerhead shadow UI class", 55, shadowClass);
    const storedAttribute = (evidence.attributes ?? []).some((name) => name.includes("-hammerhead-stored-value")) ||
      bodies.includes("-hammerhead-stored-value");
    addSignal(signals, "dom", "Hammerhead stored-value attribute", 60, storedAttribute);
    return candidate("hammerhead", signals);
  }
};
