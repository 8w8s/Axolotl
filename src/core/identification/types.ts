export const IDENTIFICATION_BODY_LIMIT = 262144;

export const ENGINE_IDS = [
  "scramjet",
  "zeolite",
  "ultraviolet",
  "dynamo",
  "stomp",
  "hammerhead",
  "girici"
] as const;

export type EngineId = (typeof ENGINE_IDS)[number];
export type IdentificationChannel = "tab" | "dom" | "url" | "http" | "redirect" | "tls" | "script" | "stylesheet";

export interface TlsEvidence {
  protocol?: string;
  cipher?: string;
  alpn?: string[];
}

export interface IdentificationEvidence {
  url?: string;
  resourceUrls?: string[];
  redirectUrls?: string[];
  headers?: Record<string, string | string[] | undefined>;
  bodies?: Record<string, string>;
  globals?: Record<string, boolean>;
  symbols?: Record<string, boolean>;
  properties?: Record<string, boolean>;
  attributes?: string[];
  classNames?: string[];
  tls?: TlsEvidence;
  collectionErrors?: string[];
}

export interface IdentificationSignal {
  channel: IdentificationChannel;
  name: string;
  weight: number;
}

export interface EngineCandidate {
  engine: EngineId;
  score: number;
  signals: IdentificationSignal[];
}

export interface EngineIdentification {
  engine: EngineId | "unknown";
  confidence: number;
  candidates: EngineCandidate[];
  reason: string;
}

export interface EngineDetector {
  readonly engine: EngineId;
  detect(evidence: IdentificationEvidence): EngineCandidate;
}
