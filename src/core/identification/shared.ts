import type {
  EngineCandidate,
  EngineId,
  EngineIdentification,
  IdentificationChannel,
  IdentificationEvidence,
  IdentificationSignal
} from "./types.js";

export function urlsOf(evidence: IdentificationEvidence): string[] {
  return [
    evidence.url,
    ...(evidence.resourceUrls ?? []),
    ...(evidence.redirectUrls ?? [])
  ].filter((value): value is string => typeof value === "string");
}

export function bodiesOf(evidence: IdentificationEvidence): string {
  return Object.values(evidence.bodies ?? {}).join("\n");
}

export function headersOf(evidence: IdentificationEvidence): Record<string, string | string[] | undefined> {
  const output: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(evidence.headers ?? {})) output[name.toLowerCase()] = value;
  return output;
}

export function hasGlobal(evidence: IdentificationEvidence, name: string): boolean {
  return evidence.globals?.[name] === true;
}

export function hasSymbol(evidence: IdentificationEvidence, name: string): boolean {
  return evidence.symbols?.[name] === true;
}

export function hasProperty(evidence: IdentificationEvidence, name: string): boolean {
  return evidence.properties?.[name] === true;
}

export function addSignal(
  signals: IdentificationSignal[],
  channel: IdentificationChannel,
  name: string,
  weight: number,
  matched: boolean
): void {
  if (!matched || signals.some((signal) => signal.name === name)) return;
  signals.push({ channel, name, weight });
}

export function candidate(engine: EngineId, signals: IdentificationSignal[]): EngineCandidate {
  return {
    engine,
    score: Math.min(100, signals.reduce((total, signal) => total + signal.weight, 0)),
    signals
  };
}

export function unknownIdentification(
  reason: string,
  candidates: EngineCandidate[] = []
): EngineIdentification {
  return { engine: "unknown", confidence: 0, candidates, reason };
}
