import { SUITES } from "./types.js";
import type { AxolotlConfig, CompositeConfig, ResolvedTarget, SuiteId, TargetConfig } from "./types.js";

export const DEFAULT_CONFIG: AxolotlConfig = {
  label: "local-run",
  targets: [],
  suites: [...SUITES],
  iterations: 3,
  timeoutMs: 15000,
  maxRedirects: 10,
  concurrency: 1,
  output: "./axolotl-results",
  externalTargets: false,
  externalConsent: false,
  viewport: { width: 1280, height: 720 },
  seed: 1729
};

export class ConfigError extends Error {
  readonly exitCode = 2;

  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown, fallback: string, path: string, errors: string[]): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.trim() === "") {
    errors.push(`${path} must be a non-empty string`);
    return fallback;
  }
  return value;
}

function numberValue(
  value: unknown,
  fallback: number,
  path: string,
  errors: string[],
  min: number,
  max: number
): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    errors.push(`${path} must be an integer from ${min} to ${max}`);
    return fallback;
  }
  return value;
}

function booleanValue(value: unknown, fallback: boolean, path: string, errors: string[]): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    errors.push(`${path} must be a boolean`);
    return fallback;
  }
  return value;
}

function parseTarget(value: unknown, index: number, errors: string[]): TargetConfig {
  if (typeof value === "string") {
    return { label: `target-${index + 1}`, url: value };
  }
  if (!isRecord(value)) {
    errors.push(`targets[${index}] must be an object or URL string`);
    return { label: `target-${index + 1}` };
  }
  const label = stringValue(value.label, `target-${index + 1}`, `targets[${index}].label`, errors);
  const target: TargetConfig = { label };
  for (const key of ["url", "proxyUrl", "adapter", "baselineUrl", "engineVersion"] as const) {
    const field = value[key];
    if (field !== undefined) {
      if (typeof field !== "string" || field.trim() === "") {
        errors.push(`targets[${index}].${key} must be a non-empty string`);
      } else {
        target[key] = field;
      }
    }
  }
  return target;
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function isLoopbackUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

function parseComposite(value: unknown, errors: string[]): CompositeConfig | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value) || !isRecord(value.weights)) {
    errors.push("composite.weights must be an object");
    return undefined;
  }
  const weights: CompositeConfig["weights"] = {};
  for (const [suite, weight] of Object.entries(value.weights)) {
    if (!SUITES.includes(suite as SuiteId)) {
      errors.push(`composite.weights contains an unknown suite: ${suite}`);
      continue;
    }
    if (typeof weight !== "number" || !Number.isFinite(weight) || weight < 0) {
      errors.push(`composite.weights.${suite} must be a finite non-negative number`);
      continue;
    }
    weights[suite as SuiteId] = weight;
  }
  if (!Object.values(weights).some((weight) => weight > 0)) {
    errors.push("composite.weights must include a positive weight");
  }
  return { weights };
}

export function parseConfig(input: unknown): AxolotlConfig {
  if (!isRecord(input)) throw new ConfigError("Configuration must be a JSON object");
  const errors: string[] = [];
  const composite = parseComposite(input.composite, errors);
  const rawSuites = input.suites === undefined ? DEFAULT_CONFIG.suites : input.suites;
  if (!Array.isArray(rawSuites) || rawSuites.length === 0) {
    errors.push("suites must be a non-empty array");
  }
  const suites = Array.isArray(rawSuites)
    ? rawSuites.filter((suite): suite is SuiteId => typeof suite === "string" && SUITES.includes(suite as SuiteId))
    : [...DEFAULT_CONFIG.suites];
  if (Array.isArray(rawSuites) && suites.length !== rawSuites.length) {
    errors.push(`suites contains an unknown value. Choose from ${SUITES.join(", ")}`);
  }
  const rawTargets = input.targets === undefined ? [] : input.targets;
  if (!Array.isArray(rawTargets)) errors.push("targets must be an array");
  const targets = Array.isArray(rawTargets)
    ? rawTargets.map((target, index) => parseTarget(target, index, errors))
    : [];
  const viewportInput = isRecord(input.viewport) ? input.viewport : {};
  const config: AxolotlConfig = {
    label: stringValue(input.label, DEFAULT_CONFIG.label, "label", errors),
    targets,
    suites: [...new Set(suites)],
    iterations: numberValue(input.iterations, DEFAULT_CONFIG.iterations, "iterations", errors, 1, 20),
    timeoutMs: numberValue(input.timeoutMs, DEFAULT_CONFIG.timeoutMs, "timeoutMs", errors, 100, 120000),
    maxRedirects: numberValue(input.maxRedirects, DEFAULT_CONFIG.maxRedirects, "maxRedirects", errors, 0, 50),
    concurrency: numberValue(input.concurrency, DEFAULT_CONFIG.concurrency, "concurrency", errors, 1, 8),
    output: stringValue(input.output, DEFAULT_CONFIG.output, "output", errors),
    externalTargets: booleanValue(input.externalTargets, false, "externalTargets", errors),
    externalConsent: booleanValue(input.externalConsent, false, "externalConsent", errors),
    viewport: {
      width: numberValue(viewportInput.width, 1280, "viewport.width", errors, 320, 3840),
      height: numberValue(viewportInput.height, 720, "viewport.height", errors, 240, 2160)
    },
    seed: numberValue(input.seed, DEFAULT_CONFIG.seed, "seed", errors, 0, 2147483647),
    ...(composite ? { composite } : {})
  };
  for (const key of ["engineLabel", "engineVersion"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.trim() === "") {
      errors.push(`${key} must be a non-empty string`);
    } else {
      config[key] = value;
    }
  }
  for (const [index, target] of targets.entries()) {
    for (const key of ["url", "proxyUrl", "baselineUrl"] as const) {
      const value = target[key];
      if (value && !validHttpUrl(value)) errors.push(`targets[${index}].${key} must be an HTTP or HTTPS URL`);
    }
    if (target.baselineUrl && !target.url) errors.push(`targets[${index}].baselineUrl requires targets[${index}].url`);
    for (const key of ["url", "proxyUrl", "baselineUrl"] as const) {
      const value = target[key];
      if (value && !isLoopbackUrl(value)) {
        if (!config.externalTargets) errors.push("External targets and proxies require externalTargets: true");
        if (!config.externalConsent) errors.push("External targets and proxies require explicit externalConsent: true");
      }
    }
  }
  if (errors.length > 0) throw new ConfigError(errors.join("; "));
  return config;
}

export function configWithOverrides(
  base: AxolotlConfig,
  overrides: {
    url?: string;
    suites?: string;
    iterations?: number;
    label?: string;
    allowExternal?: boolean;
    engineLabel?: string;
    engineVersion?: string;
  }
): AxolotlConfig {
  const targets = overrides.url
    ? [...base.targets, { label: overrides.label ?? "cli-target", url: overrides.url }]
    : base.targets;
  const suites = overrides.suites
    ? overrides.suites.split(",").map((suite) => suite.trim()).filter(Boolean)
    : base.suites;
  return parseConfig({
    ...base,
    label: overrides.label ?? base.label,
    targets,
    suites,
    iterations: overrides.iterations ?? base.iterations,
    externalTargets: overrides.allowExternal ? true : base.externalTargets,
    externalConsent: overrides.allowExternal ? true : base.externalConsent,
    engineLabel: overrides.engineLabel ?? base.engineLabel,
    engineVersion: overrides.engineVersion ?? base.engineVersion
  });
}

export function resolveTargets(config: AxolotlConfig, mode: "cli" | "hosted"): ResolvedTarget[] {
  if (mode === "hosted") {
    return [{
      id: "current",
      label: config.engineLabel ?? "current browsing context",
      kind: "current",
      url: config.targets[0]?.url,
      scope: config.targets[0]?.url ? "external" : "fixture"
    }];
  }
  if (config.targets.length === 0) {
    return [{ id: "native", label: "native baseline", kind: "native", scope: "fixture" }];
  }
  const targets: ResolvedTarget[] = [];
  config.targets.forEach((target, index) => {
    const id = `target-${index + 1}`;
    const scope = target.url ? "external" : "fixture";
    targets.push({
      id: `native-${index + 1}`,
      label: `native baseline for ${target.label}`,
      kind: "native",
      url: target.baselineUrl ?? target.url,
      baselineFor: id,
      scope
    });
    targets.push({
      id,
      label: target.label,
      kind: target.proxyUrl || target.adapter ? "proxy" : "native",
      url: target.url,
      proxyUrl: target.proxyUrl,
      adapter: target.adapter,
      engineVersion: target.engineVersion,
      scope
    });
  });
  return targets;
}

export function plannedNetworkActivity(config: AxolotlConfig): string[] {
  const activity = ["Loopback fixture servers on two origins and one controlled leak catcher"];
  for (const target of config.targets) {
    if (target.url) activity.push(`User configured target: ${target.url}`);
    if (target.proxyUrl) activity.push(`User configured proxy: ${target.proxyUrl}`);
  }
  if (config.targets.some((target) => [target.url, target.proxyUrl, target.baselineUrl].some((value) => value && !isLoopbackUrl(value)))) {
    activity.push("External network requests occur only after both external target consent switches are enabled");
  }
  return activity;
}
