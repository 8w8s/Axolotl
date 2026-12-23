import { addSignal, bodiesOf, candidate, hasGlobal, hasSymbol, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const GLOBALS = [
  ["$scramjet", 40],
  ["$scramjetController", 45],
  ["$scramjet$wrap", 35],
  ["$scramjet$prop", 30],
  ["$scramjet$call", 30],
  ["$scramjet$rewrite", 35]
] as const;

const URL_MARKERS = [
  ["/~/sj/", 50],
  ["/scramjet/scramjet.js", 40],
  ["/scramjet/scramjet.wasm", 40],
  ["/controller/controller.inject.js", 40]
] as const;

const BODY_MARKERS = [
  ["$scramjet$messagetype", 35],
  ["$scramjet$origin", 30],
  ["$scramjet$clientid", 30],
  ["$scramjet$target", 30],
  ["$scramjet$wrap", 60],
  ["$scramjet__", 40],
  ["$scramjet$prop", 40],
  ["$scramjet$call", 40],
  ["$scramjet$clean", 40],
  ["$scramjet$import", 45],
  ["$scramjet$rewrite", 35],
  ["$scramjet$meta", 40],
  ["$scramjet$pushsourcemap", 50],
  ["$scramjet$registerrealm", 55],
  ["$scramjet$standin", 40],
  ["$scramjet$tryset", 40],
  ["$scramjet$temploc", 40],
  ["$scramjet$tempreceiver", 40],
  ["$scramjet$tempcallee", 40],
  ["$scramjet$tempunused", 40]
] as const;

export const scramjetDetector: EngineDetector = {
  engine: "scramjet",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    for (const [name, weight] of GLOBALS) {
      addSignal(signals, "tab", `global ${name}`, weight, hasGlobal(evidence, name));
    }
    addSignal(signals, "tab", "scramjet client symbol", 60, hasSymbol(evidence, "scramjet client global"));
    addSignal(signals, "tab", "scramjet raw frames symbol", 45, hasSymbol(evidence, "scramjet raw frames"));
    const urls = urlsOf(evidence);
    const bodies = bodiesOf(evidence);
    for (const [marker, weight] of URL_MARKERS) {
      const inUrls = urls.some((url) => url.includes(marker));
      const inBodies = bodies.includes(marker);
      addSignal(
        signals,
        inUrls ? "url" : "script",
        inUrls ? `URL ${marker}` : `raw body ${marker}`,
        weight,
        inUrls || inBodies
      );
    }
    addSignal(
      signals,
      "dom",
      "raw scramjet injection attribute",
      80,
      bodies.includes('scramjet-injected="true"') || bodies.includes("scramjet-injected='true'")
    );
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("scramjet", signals);
  }
};
