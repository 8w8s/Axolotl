import { addSignal, bodiesOf, candidate, hasGlobal, hasProperty, hasSymbol, urlsOf } from "./shared.js";
import type { EngineDetector, IdentificationEvidence, IdentificationSignal } from "./types.js";

const GLOBALS = [
  ["$dy$loc$", 45],
  ["$dy$top", 35],
  ["$dy$eval", 40],
  ["$dy$e", 25],
  ["$dy$m", 25],
  ["$dy$i", 25],
  ["$dy$k", 25],
  ["$dy$n", 25],
  ["$dy$jsr", 35]
] as const;

const URL_MARKERS = [
  ["/dynamo/~/", 50],
  ["/dynamo/host.js", 45],
  ["!/data?u=", 40],
  ["!/worker?u=", 40],
  ["!/log", 25]
] as const;

const BODY_MARKERS = [
  ["$dy$loc$", 35],
  ["$dy$top", 35],
  ["$dy$eval", 40],
  ["$dy$jsr", 30],
  ["dynamo-lifecycle:", 40],
  ["dy: \"conduit?\"", 45],
  ["dy: 'conduit?'", 45],
  ["dy: \"worker\"", 35],
  ["dy: 'worker'", 35],
  ["dynamo: \"url\"", 45],
  ["dynamo: 'url'", 45]
] as const;

export const dynamoDetector: EngineDetector = {
  engine: "dynamo",
  detect(evidence: IdentificationEvidence) {
    const signals: IdentificationSignal[] = [];
    addSignal(signals, "tab", "Dynamo runtime symbol", 65, hasSymbol(evidence, "dynamo"));
    for (const [name, weight] of GLOBALS) {
      const present = hasGlobal(evidence, name) || hasProperty(evidence, `Object.prototype.${name}`);
      addSignal(signals, "tab", `global ${name}`, weight, present);
    }
    const urls = urlsOf(evidence);
    for (const [marker, weight] of URL_MARKERS) {
      addSignal(signals, "url", `URL ${marker}`, weight, urls.some((url) => url.includes(marker)));
    }
    const bodies = bodiesOf(evidence);
    const bootMarker = /data-dy\s*=/.test(bodies) || (evidence.attributes ?? []).includes("data-dy");
    addSignal(signals, "dom", "Dynamo boot configuration", 75, bootMarker);
    for (const [marker, weight] of BODY_MARKERS) {
      addSignal(signals, "script", `raw script ${marker}`, weight, bodies.includes(marker));
    }
    return candidate("dynamo", signals);
  }
};
