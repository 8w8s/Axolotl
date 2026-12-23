import { addSignal, bodiesOf, candidate, hasGlobal, hasSymbol, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const GLOBALS = [
  ["__ZL", 45],
  ["__zl", 35],
  ["__zlVO", 40],
  ["__zlSwCtl", 45],
  ["__zlAnc", 50],
  ["__zlRG", 35],
  ["__zlEvalShim", 40],
  ["__zlNativePM", 40],
  ["__zlPerfStack", 35],
  ["__zlSCTShim", 35]
] as const;

const BODY_MARKERS = [
  ["__zlEvalShim", 30],
  ["__zlNativePM", 30],
  ["__zlRG", 25],
  ["__zlPerfStack", 25],
  ["__zlSCTShim", 25],
  ["/__zl_navh__/", 35]
] as const;

export const zeoliteDetector: EngineDetector = {
  engine: "zeolite",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    for (const [name, weight] of GLOBALS) {
      addSignal(signals, "tab", `global ${name}`, weight, hasGlobal(evidence, name));
    }
    addSignal(signals, "tab", "Zeolite location symbol", 55, hasSymbol(evidence, "__zlLocation"));
    const urls = urlsOf(evidence);
    addSignal(signals, "url", "Zeolite navigation route", 55, urls.some((url) => url.includes("/__zl_navh__/")));
    const bodies = bodiesOf(evidence);
    addSignal(signals, "dom", "raw Zeolite init configuration", 80, bodies.includes("window.__ZL="));
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("zeolite", signals);
  }
};
