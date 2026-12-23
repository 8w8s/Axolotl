import { dynamoDetector } from "./dynamo.js";
import { giriciDetector } from "./girici.js";
import { hammerheadDetector } from "./hammerhead.js";
import { scramjetDetector } from "./scramjet.js";
import { unknownIdentification } from "./shared.js";
import { stompDetector } from "./stomp.js";
import { ultravioletDetector } from "./ultraviolet.js";
import { zeoliteDetector } from "./zeolite.js";
import type {
  EngineDetector,
  EngineIdentification,
  IdentificationEvidence
} from "./types.js";

export * from "./types.js";
export { unknownIdentification } from "./shared.js";
export { collectBrowserEvidence } from "./collect.js";

export const ENGINE_DETECTORS = [
  scramjetDetector,
  zeoliteDetector,
  ultravioletDetector,
  dynamoDetector,
  stompDetector,
  hammerheadDetector,
  giriciDetector
] as const satisfies readonly EngineDetector[];

const MATCH_THRESHOLD = 55;
const AMBIGUITY_MARGIN = 15;

export function identifyEngine(
  evidence: IdentificationEvidence,
  detectors: readonly EngineDetector[] = ENGINE_DETECTORS
): EngineIdentification {
  const candidates = detectors
    .map((detector) => detector.detect(evidence))
    .filter((candidate) => candidate.score > 0)
    .sort((left, right) => right.score - left.score || left.engine.localeCompare(right.engine));
  const top = candidates[0];
  const collectionNote = (evidence.collectionErrors?.length ?? 0) > 0 ? " Some evidence was unavailable." : "";
  if (!top || top.score < MATCH_THRESHOLD) {
    return unknownIdentification(`No engine signature reached the identification threshold.${collectionNote}`, candidates);
  }
  const second = candidates[1];
  if (second && top.score - second.score < AMBIGUITY_MARGIN) {
    return unknownIdentification(
      `Evidence is ambiguous between ${top.engine} and ${second.engine}.${collectionNote}`,
      candidates
    );
  }
  const margin = second ? top.score - second.score : top.score;
  const confidence = Math.round(Math.min(0.99, (top.score / 100) * Math.min(1, margin / 30)) * 100) / 100;
  return {
    engine: top.engine,
    confidence,
    candidates,
    reason: `Matched ${top.engine} from ${top.signals.length} observable signals.${collectionNote}`
  };
}
