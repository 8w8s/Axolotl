import { hashConfig } from "./hash.js";
import { parseConfig, resolveTargets } from "./config.js";
import { CHECK_DEFINITIONS, definitionById, definitionsForSuites } from "./registry.js";
import { compositeRun, scoreRun, statusFromObservation } from "./scoring.js";
import type {
  AxolotlConfig,
  BenchmarkResult,
  CheckDefinition,
  CheckObservation,
  CheckResult,
  ResolvedTarget,
  RunnerHooks,
  Runtime,
  RuntimeContext,
  Status
} from "./types.js";

export class HarnessError extends Error {
  readonly exitCode = 1;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HarnessError";
  }
}

export class RunnerCancelledError extends Error {
  constructor() {
    super("Run cancelled");
    this.name = "RunnerCancelledError";
  }
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

export function rotated<T>(values: T[], seed: number): T[] {
  const output = [...values];
  const random = seededRandom(seed);
  for (let index = output.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    const current = output[index] as T;
    output[index] = output[other] as T;
    output[other] = current;
  }
  return output;
}

function targetOrder(targets: ResolvedTarget[], iteration: number, seed: number): ResolvedTarget[] {
  const orderSeed = seed + iteration * 17;
  if (!targets.some((target) => target.scope === "external")) return rotated(targets, orderSeed);
  const native = rotated(targets.filter((target) => target.kind === "native"), orderSeed);
  const others = rotated(targets.filter((target) => target.kind !== "native"), orderSeed + 1);
  return [...native, ...others];
}

function hasExternalDocument(config: AxolotlConfig, mode: "cli" | "hosted"): boolean {
  if (!config.targets.some((target) => target.url)) return false;
  return mode === "cli" || (config.externalTargets && config.externalConsent);
}

export function definitionsForTarget(
  config: AxolotlConfig,
  target: ResolvedTarget,
  mode: "cli" | "hosted"
): CheckDefinition[] {
  const includeExternal = hasExternalDocument(config, mode);
  if (mode === "hosted") {
    return CHECK_DEFINITIONS.filter((definition) =>
      config.suites.includes(definition.suite) &&
      (definition.scope === "fixture" || includeExternal)
    );
  }
  const definitions = definitionsForSuites(config.suites, mode, includeExternal);
  return target.scope === "external"
    ? definitions
    : definitions.filter((definition) => definition.scope === "fixture");
}

function unavailableExternalFixture(target: ResolvedTarget, definition: CheckDefinition): CheckObservation | null {
  if (target.scope !== "external" || definition.scope === "external") return null;
  return {
    status: "unknown",
    durationMs: "unknown",
    reason: "Controlled fixture procedures are not run against external targets. Only the optional document observation is available",
    raw: { externalTarget: true, controlledFixture: false }
  };
}

function errorKind(error: unknown): CheckObservation["errorKind"] {
  if (!(error instanceof Error)) return undefined;
  if (error.name === "AbortError" || error.name === "TimeoutError") return "timeout";
  if (error.name === "BootError") return "boot";
  if (error.name === "ChallengeError") return "challenge";
  if (error instanceof HarnessError) return "harness";
  return undefined;
}

function errorStatus(kind: CheckObservation["errorKind"]): Status {
  if (kind === "timeout" || kind === "dnf") return "dnf";
  if (kind === "boot") return "boot-fail";
  if (kind === "challenge") return "challenge";
  return "fail";
}

async function executeWithTimeout(
  runtime: Runtime,
  context: RuntimeContext,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<CheckObservation> {
  if (parentSignal?.aborted || context.signal.aborted) throw new RunnerCancelledError();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelListener: (() => void) | undefined;
  const cancellation = new Promise<never>((_, reject) => {
    if (!parentSignal) return;
    cancelListener = () => {
      controller.abort(parentSignal.reason);
      reject(new RunnerCancelledError());
    };
    parentSignal.addEventListener("abort", cancelListener, { once: true });
  });
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Check exceeded ${timeoutMs} ms`);
      error.name = "TimeoutError";
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      runtime.execute({ ...context, signal: controller.signal }),
      timeout,
      cancellation
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    if (parentSignal && cancelListener) parentSignal.removeEventListener("abort", cancelListener);
  }
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>
): Promise<R[]> {
  const output = new Array<R>(values.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (next < values.length) {
      const index = next;
      next += 1;
      const value = values[index];
      if (value !== undefined) output[index] = await mapper(value);
    }
  });
  await Promise.all(workers);
  return output;
}

async function collectMetadata(runtime: Runtime, signal?: AbortSignal): Promise<BenchmarkResult["metadata"]> {
  if (signal?.aborted) throw new RunnerCancelledError();
  let cancelListener: (() => void) | undefined;
  const cancellation = new Promise<never>((_, reject) => {
    if (!signal) return;
    cancelListener = () => reject(new RunnerCancelledError());
    signal.addEventListener("abort", cancelListener, { once: true });
  });
  try {
    return await Promise.race([runtime.metadata(), cancellation]);
  } catch (error) {
    if (error instanceof RunnerCancelledError || signal?.aborted) throw new RunnerCancelledError();
    throw new HarnessError("Could not collect runtime metadata", { cause: error });
  } finally {
    if (signal && cancelListener) signal.removeEventListener("abort", cancelListener);
  }
}

export async function runBenchmark(
  inputConfig: AxolotlConfig,
  runtime: Runtime,
  hooks: RunnerHooks = {}
): Promise<BenchmarkResult> {
  const config = parseConfig(inputConfig);
  const targets = resolveTargets(config, runtime.mode);
  const now = hooks.now ?? (() => new Date());
  const started = now();
  const seed = hooks.randomSeed ?? config.seed;
  const plannedIds = [...new Set(targets.flatMap((target) =>
    definitionsForTarget(config, target, runtime.mode).map((definition) => definition.id)
  ))];
  hooks.onEvent?.({ type: "planned", targets, checkIds: plannedIds });
  const metadata = await collectMetadata(runtime, hooks.signal);
  if (hooks.repositoryCommit !== undefined) metadata.repositoryCommit = hooks.repositoryCommit;
  const checks: CheckResult[] = [];
  const runOrder: BenchmarkResult["runOrder"] = [];
  const fixtures = hooks.fixtures ?? {};

  for (let iteration = 1; iteration <= config.iterations; iteration += 1) {
    if (hooks.signal?.aborted) throw new RunnerCancelledError();
    const orderedTargets = targetOrder(targets, iteration, seed);
    const targetRuns = orderedTargets.map((target, targetIndex) => {
      const checkSeed = seed + iteration * 13 + targetIndex * 7;
      const definitions = rotated(definitionsForTarget(config, target, runtime.mode), checkSeed);
      return { targetId: target.id, checkIds: definitions.map((definition) => definition.id), seed: checkSeed };
    });
    runOrder.push({
      iteration,
      targetIds: orderedTargets.map((target) => target.id),
      checkIds: targetRuns.flatMap((target) => target.checkIds),
      seed: seed + iteration,
      targetRuns
    });
    for (const [targetIndex, target] of orderedTargets.entries()) {
      const targetRun = targetRuns[targetIndex];
      if (!targetRun) continue;
      const definitions = targetRun.checkIds.map(definitionById);
      await mapWithConcurrency(definitions, config.concurrency, async (definition) => {
        if (hooks.signal?.aborted) throw new RunnerCancelledError();
        const startedAt = now();
        const startedMs = startedAt.getTime();
        hooks.onEvent?.({ type: "check-start", checkId: definition.id, targetId: target.id, iteration });
        let observation: CheckObservation;
        const unavailable = unavailableExternalFixture(target, definition);
        try {
          observation = unavailable ?? await executeWithTimeout(runtime, {
            config,
            target,
            definition,
            iteration,
            signal: hooks.signal ?? new AbortController().signal,
            fixtures,
            mode: runtime.mode
          }, config.timeoutMs, hooks.signal);
        } catch (error) {
          if (error instanceof RunnerCancelledError || hooks.signal?.aborted) throw new RunnerCancelledError();
          if (error instanceof HarnessError) throw error;
          const kind = errorKind(error);
          observation = {
            status: errorStatus(kind),
            errorKind: kind,
            reason: error instanceof Error ? error.message : String(error),
            raw: { error: error instanceof Error ? error.message : String(error) }
          };
        }
        const finishedAt = now();
        const result: CheckResult = {
          id: definition.id,
          suite: definition.suite,
          title: definition.title,
          procedure: definition.procedure,
          targetId: target.id,
          targetLabel: target.label,
          iteration,
          status: statusFromObservation(observation),
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          durationMs: observation.durationMs ?? Math.max(0, finishedAt.getTime() - startedMs),
          expectation: definition.expectation,
          actual: observation.actual ?? observation.value,
          reason: observation.reason,
          metrics: observation.metrics ?? {},
          unknownReasons: observation.unknownReasons ?? {},
          raw: observation.raw,
          scored: definition.scored
        };
        checks.push(result);
        hooks.onEvent?.({ type: "check-end", result });
        return result;
      });
    }
  }
  const finished = now();
  const partial: BenchmarkResult = {
    schemaVersion: "1.0.0",
    runId: hooks.runId ?? `run-${started.getTime()}-${seed}`,
    label: config.label,
    mode: runtime.mode,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    config,
    configHash: hashConfig(config),
    metadata,
    runOrder,
    targets,
    checks,
    categories: [],
    exclusions: [],
    composite: null
  };
  const scored = scoreRun(partial);
  const scoredResult = { ...partial, categories: scored.categories, exclusions: scored.exclusions };
  const result = { ...scoredResult, composite: compositeRun(scoredResult) };
  hooks.onEvent?.({ type: "run-end", result });
  return result;
}
