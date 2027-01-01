import type { EngineIdentification } from "./identification/types.js";

export const SUITES = [
  "fidelity",
  "redirects",
  "iframes",
  "security",
  "reliability",
  "performance"
] as const;

export type SuiteId = (typeof SUITES)[number];

export const STATUSES = [
  "pass",
  "partial",
  "fail",
  "challenge",
  "boot-fail",
  "dnf",
  "unknown",
  "not-applicable"
] as const;

export type Status = (typeof STATUSES)[number];
export type RunMode = "cli" | "hosted";
export type CapabilityLevel = "available" | "limited" | "unavailable";
export type TargetKind = "native" | "proxy" | "current";
export type CheckScope = "fixture" | "external";

export interface Viewport {
  width: number;
  height: number;
}

export interface TargetConfig {
  label: string;
  url?: string;
  proxyUrl?: string;
  adapter?: string;
  baselineUrl?: string;
  engineVersion?: string;
}

export interface CompositeConfig {
  weights: Partial<Record<SuiteId, number>>;
}

export interface CompositeInput {
  suite: SuiteId;
  score: number | null;
  weight: number;
  normalizedWeight: number;
}

export interface CompositeTargetResult {
  targetId: string;
  targetLabel: string;
  score: number | null;
  gate: "pass" | "fail" | "unknown";
  securityGate: "pass" | "fail" | "unknown";
  inputs: CompositeInput[];
  reason?: string;
}

export interface CompositeResult {
  formula: string;
  normalization: string;
  weights: Partial<Record<SuiteId, number>>;
  targets: CompositeTargetResult[];
}

export interface AxolotlConfig {
  label: string;
  targets: TargetConfig[];
  suites: SuiteId[];
  iterations: number;
  timeoutMs: number;
  maxRedirects: number;
  concurrency: number;
  output: string;
  externalTargets: boolean;
  externalConsent: boolean;
  viewport: Viewport;
  seed: number;
  engineLabel?: string;
  engineVersion?: string;
  composite?: CompositeConfig;
}

export interface ResolvedTarget {
  id: string;
  label: string;
  kind: TargetKind;
  url?: string;
  proxyUrl?: string;
  adapter?: string;
  engineVersion?: string;
  baselineFor?: string;
  scope: CheckScope;
}

export type ProcedureId =
  | "dom-fidelity"
  | "module-worker"
  | "fetch-xhr"
  | "forms-storage"
  | "postmessage-history"
  | "iframe-srcdoc"
  | "service-worker"
  | "wasm"
  | "url-masking"
  | "script-rewrite"
  | "integrity"
  | "blob-data"
  | "http-cookies"
  | "event-stream"
  | "websocket"
  | "download-upload"
  | "streams-range"
  | "redirect-status"
  | "redirect-relative"
  | "redirect-cross-origin"
  | "redirect-loop"
  | "redirect-method"
  | "redirect-fragment"
  | "redirect-headers"
  | "redirect-meta-js"
  | "iframe-origin"
  | "iframe-sandbox"
  | "iframe-top-opener"
  | "iframe-postmessage"
  | "iframe-csp-xfo"
  | "iframe-storage"
  | "security-leak"
  | "security-origin"
  | "security-headers"
  | "security-cors"
  | "security-service-worker-scope"
  | "security-cache"
  | "security-parser"
  | "reliability-timeout"
  | "reliability-errors"
  | "reliability-retry-partial"
  | "reliability-classification"
  | "performance-load"
  | "performance-spa"
  | "performance-resources"
  | "external-document";

export interface CheckDefinition {
  id: string;
  suite: SuiteId;
  title: string;
  description: string;
  procedure: ProcedureId;
  fixture: string;
  expectation: string;
  scope: CheckScope;
  modes: RunMode[];
  capabilities: string[];
  scored: boolean;
  hostedLevel: CapabilityLevel;
  hostedReason: string;
}

export type MetricValue = number | "unknown";

export interface CheckObservation {
  status?: Status;
  durationMs?: number | "unknown";
  value?: unknown;
  expected?: unknown;
  actual?: unknown;
  reason?: string;
  metrics?: Record<string, MetricValue>;
  unknownReasons?: Record<string, string>;
  raw?: unknown;
  errorKind?: "timeout" | "dnf" | "boot" | "challenge" | "harness";
}

export interface CheckResult {
  id: string;
  suite: SuiteId;
  title: string;
  procedure: ProcedureId;
  targetId: string;
  targetLabel: string;
  iteration: number;
  status: Status;
  startedAt: string;
  finishedAt: string;
  durationMs: number | "unknown";
  expectation: string;
  actual?: unknown;
  reason?: string;
  metrics: Record<string, MetricValue>;
  unknownReasons: Record<string, string>;
  raw?: unknown;
  scored: boolean;
}

export interface RunMetadata {
  browser: string;
  browserVersion: string;
  os: string;
  host: string;
  engineLabel: string;
  engineVersion: string;
  engineVersions: Record<string, string>;
  nodeVersion: string;
  mode: RunMode;
  viewport: Viewport;
  isolatedWorld: boolean;
  isolationReason: string;
  contextIsolation: "browser-context" | "iframe" | "none";
  contextIsolationReason: string;
  proxyHooksMayAffectHarness: boolean;
  repositoryCommit: string;
  identifications: Record<string, EngineIdentification>;
}

export interface CategoryScore {
  suite: SuiteId;
  targetId: string;
  targetLabel: string;
  reference: boolean;
  score: number | null;
  passed: number;
  partial: number;
  failed: number;
  excluded: number;
  unknown: number;
  total: number;
  gate: "pass" | "fail" | "unknown";
  timing?: TimingSummary;
  speedRatio?: number | null;
}

export interface TimingSummary {
  medianMs: number | "unknown";
  minMs: number | "unknown";
  maxMs: number | "unknown";
  sampleCount: number;
}

export interface BenchmarkResult {
  schemaVersion: "1.0.0";
  runId: string;
  label: string;
  mode: RunMode;
  startedAt: string;
  finishedAt: string;
  config: AxolotlConfig;
  configHash: string;
  metadata: RunMetadata;
  runOrder: Array<{
    iteration: number;
    targetIds: string[];
    checkIds: string[];
    seed: number;
    targetRuns: Array<{ targetId: string; checkIds: string[]; seed: number }>;
  }>;
  targets: ResolvedTarget[];
  checks: CheckResult[];
  categories: CategoryScore[];
  exclusions: Array<{ checkId: string; targetId: string; iteration: number; reason: string }>;
  composite: CompositeResult | null;
}

export interface RuntimeContext {
  config: AxolotlConfig;
  target: ResolvedTarget;
  definition: CheckDefinition;
  iteration: number;
  signal: AbortSignal;
  fixtures: Record<string, string>;
  mode: RunMode;
}

export interface Runtime {
  readonly mode: RunMode;
  metadata(): Promise<RunMetadata>;
  capabilities(): Promise<Record<string, CapabilityLevel>>;
  execute(context: RuntimeContext): Promise<CheckObservation>;
  close?(): Promise<void>;
}

export interface RunnerHooks {
  onEvent?(event: RunnerEvent): void;
  signal?: AbortSignal;
  now?: () => Date;
  randomSeed?: number;
  fixtures?: Record<string, string>;
  repositoryCommit?: string;
  runId?: string;
}

export type RunnerEvent =
  | { type: "planned"; targets: ResolvedTarget[]; checkIds: string[] }
  | { type: "check-start"; checkId: string; targetId: string; iteration: number }
  | { type: "check-end"; result: CheckResult }
  | { type: "run-end"; result: BenchmarkResult };

export interface EngineAdapter {
  readonly name: string;
  readonly version?: string;
  install?(): Promise<void>;
  start(): Promise<{ proxyUrl: string; version?: string }>;
  stop(): Promise<void>;
}
