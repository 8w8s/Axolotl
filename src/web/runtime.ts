import {
  IDENTIFICATION_BODY_LIMIT,
  collectBrowserEvidence,
  identifyEngine,
  unknownIdentification
} from "../core/identification/index.js";
import type { EngineIdentification } from "../core/identification/index.js";
import { fixtureObservation, unknownObservation } from "../core/observation.js";
import type {
  AxolotlConfig,
  CapabilityLevel,
  CheckObservation,
  RunMetadata,
  Runtime,
  RuntimeContext
} from "../core/types.js";

interface FixtureSession {
  readonly url: URL;
  read(id: string, timeoutMs: number, signal: AbortSignal): Promise<unknown>;
  reload(): void;
  close(): void;
}

interface PendingRead {
  id: string;
  settle(value: unknown, error?: Error): void;
}

interface ReadOptions {
  id?: string;
  timeoutMs?: number;
  params?: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function numeric(value: unknown): number | "unknown" {
  return typeof value === "number" && Number.isFinite(value) ? value : "unknown";
}

function namedError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

function abortError(): Error {
  return namedError("AbortError", "The hosted fixture read was aborted");
}

export class HostedRuntime implements Runtime {
  readonly mode = "hosted" as const;
  private readonly baseUrl: URL;
  private readonly sessions = new Set<FixtureSession>();
  private sequence = 0;

  constructor(
    private readonly config: AxolotlConfig,
    baseUrl: string | URL = document.baseURI,
    private readonly repositoryCommit = "unknown"
  ) {
    const parsed = new URL(baseUrl, document.baseURI);
    if (!parsed.pathname.endsWith("/") && !/\.[a-z0-9]+$/i.test(parsed.pathname)) {
      parsed.pathname += "/";
    }
    this.baseUrl = new URL(".", parsed);
  }

  async metadata(): Promise<RunMetadata> {
    let identification: EngineIdentification;
    try {
      identification = identifyEngine(await collectBrowserEvidence({
        fixtureBase: this.baseUrl.href,
        timeoutMs: this.config.timeoutMs,
        bodyLimit: IDENTIFICATION_BODY_LIMIT
      }));
    } catch {
      identification = unknownIdentification("Hosted engine identification was unavailable");
    }
    return {
      browser: "current browsing context",
      browserVersion: "unknown",
      os: "unknown",
      host: location.host || "unknown",
      engineLabel: this.config.engineLabel ?? "unknown",
      engineVersion: this.config.engineVersion ?? "unknown",
      engineVersions: {},
      nodeVersion: "not-applicable",
      mode: "hosted",
      viewport: this.config.viewport,
      isolatedWorld: false,
      isolationReason: "Hosted mode uses clipped iframes and validated postMessage results. Isolated-world measurement is not available",
      contextIsolation: "iframe",
      contextIsolationReason: "Each check uses a new iframe. Browser contexts, storage, cookies, and cache are not fresh",
      proxyHooksMayAffectHarness: true,
      repositoryCommit: this.repositoryCommit,
      identifications: { current: identification }
    };
  }

  async capabilities(): Promise<Record<string, CapabilityLevel>> {
    const serviceWorkers = window.isSecureContext && "serviceWorker" in navigator;
    return {
      browser: "available",
      dom: "available",
      iframes: "limited",
      "service-workers": serviceWorkers ? "limited" : "unavailable",
      "isolated-world": "unavailable",
      "raw-http": "unavailable",
      "raw-headers": "unavailable",
      "redirect-chains": "unavailable",
      "two-origins": "unavailable",
      "leak-catcher": "unavailable",
      "direct-baseline": "unavailable",
      "external-targets": "unavailable",
      "process-metrics": "unavailable"
    };
  }

  async execute(context: RuntimeContext): Promise<CheckObservation> {
    if (context.signal.aborted) throw context.signal.reason ?? abortError();
    if (context.definition.scope === "external") {
      return unknownObservation("Hosted external targets are unavailable because a direct baseline cannot be established in the static browsing context");
    }
    if (!context.definition.modes.includes("hosted") || context.definition.hostedLevel === "unavailable") {
      return unknownObservation(context.definition.hostedReason);
    }
    try {
      if (context.definition.procedure === "reliability-timeout") {
        return await this.slowFixture(context);
      }
      if (context.definition.procedure === "redirect-meta-js") {
        const readTimeout = Math.max(1, Math.floor(context.config.timeoutMs / 2) - 10);
        const values: unknown[] = [];
        for (const fixture of ["meta-redirect.html", "js-redirect.html"]) {
          values.push(await this.readFixture(context, fixture, { timeoutMs: readTimeout }));
        }
        const passes = values.map((value) => isRecord(value) && value.pass === true);
        return {
          status: passes.every(Boolean) ? "pass" : passes.some(Boolean) ? "partial" : "fail",
          actual: values,
          metrics: { completeChain: "unknown" },
          unknownReasons: { completeChain: "Complete redirect chains and raw headers are unavailable in hosted mode" },
          raw: { fixtures: values, isolatedWorld: false, contextIsolation: "iframe" }
        };
      }
      if (context.definition.procedure === "performance-load") {
        return await this.performanceLoad(context);
      }
      const value = await this.readFixture(context, context.definition.fixture);
      return this.withMetrics(context, fixtureObservation(value), value);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        return {
          status: "dnf",
          errorKind: "timeout",
          reason: errorText(error),
          raw: { error: errorText(error), isolatedWorld: false, contextIsolation: "iframe" }
        };
      }
      return unknownObservation(`Hosted fixture measurement was unavailable: ${errorText(error)}`);
    }
  }

  async close(): Promise<void> {
    for (const session of [...this.sessions]) session.close();
  }

  private fixtureUrl(context: RuntimeContext, fixture: string, params: Record<string, string> = {}): { url: URL; runId: string } {
    const file = fixture.includes(".") ? fixture : `${fixture}.html`;
    const url = new URL(`fixtures/${file}`, this.baseUrl);
    const runId = `axolotl-${++this.sequence}`;
    url.searchParams.set("axolotl-run", runId);
    url.searchParams.set("axolotl-check", context.definition.id);
    url.searchParams.set("axolotl-iteration", String(context.iteration));
    url.searchParams.set("probe", context.definition.procedure);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return { url, runId };
  }

  private openFixture(context: RuntimeContext, fixture: string, params: Record<string, string> = {}): FixtureSession {
    const { url, runId } = this.fixtureUrl(context, fixture, params);
    const host = document.createElement("div");
    host.className = "axolotl-fixture-host";
    host.setAttribute("aria-hidden", "true");
    const frame = document.createElement("iframe");
    frame.className = "axolotl-fixture-frame";
    frame.title = "Controlled Axolotl fixture";
    frame.tabIndex = -1;
    frame.referrerPolicy = "no-referrer";
    frame.style.width = `${context.config.viewport.width}px`;
    frame.style.height = `${context.config.viewport.height}px`;
    host.appendChild(frame);
    const pending = new Set<PendingRead>();
    let closed = false;

    const onMessage = (event: MessageEvent): void => {
      if (closed || event.source !== frame.contentWindow || event.origin !== url.origin) return;
      const data: unknown = event.data;
      if (!isRecord(data) || data.source !== "axolotl-fixture" || data.runId !== runId || typeof data.id !== "string") return;
      for (const entry of [...pending]) {
        if (entry.id === data.id) entry.settle(data.value);
      }
    };
    window.addEventListener("message", onMessage);

    const session: FixtureSession = {
      url,
      read: (id, timeoutMs, signal) => {
        if (closed) return Promise.reject(abortError());
        if (signal.aborted) return Promise.reject(signal.reason ?? abortError());
        return new Promise<unknown>((resolve, reject) => {
          let settled = false;
          const finish = (value: unknown, error?: Error): void => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            pending.delete(entry);
            if (error) reject(error);
            else resolve(value);
          };
          const entry: PendingRead = { id, settle: finish };
          const onAbort = (): void => finish(undefined, abortError());
          const timer = setTimeout(() => {
            finish(undefined, namedError("TimeoutError", `Fixture ${id} did not publish a valid result before the deadline`));
          }, timeoutMs);
          pending.add(entry);
          signal.addEventListener("abort", onAbort, { once: true });
        });
      },
      reload: () => {
        if (closed) throw abortError();
        const target = frame.contentWindow;
        if (!target) throw new Error("The fixture window is unavailable for its second load");
        target.location.reload();
      },
      close: () => {
        if (closed) return;
        closed = true;
        window.removeEventListener("message", onMessage);
        for (const entry of [...pending]) entry.settle(undefined, abortError());
        pending.clear();
        host.remove();
        this.sessions.delete(session);
      }
    };
    this.sessions.add(session);
    document.body.appendChild(host);
    frame.src = url.href;
    return session;
  }

  private async readFixture(context: RuntimeContext, fixture: string, options: ReadOptions = {}): Promise<unknown> {
    const session = this.openFixture(context, fixture, options.params);
    try {
      return await session.read(
        options.id ?? context.definition.id,
        options.timeoutMs ?? Math.max(1, context.config.timeoutMs - 25),
        context.signal
      );
    } finally {
      session.close();
    }
  }

  private async slowFixture(context: RuntimeContext): Promise<CheckObservation> {
    const timeoutMs = Math.max(1, Math.min(150, Math.floor(context.config.timeoutMs / 2)));
    const session = this.openFixture(context, "slow.html", { delay: String(Math.max(500, timeoutMs * 2)) });
    try {
      // Outside the inner catch on purpose: a page that never loads is a DNF, not a pass.
      await session.read("reliability-timeout-started", Math.max(1, context.config.timeoutMs - timeoutMs - 50), context.signal);
      try {
        const value = await session.read(context.definition.id, timeoutMs, context.signal);
        return {
          status: "fail",
          reason: "The controlled slow fixture completed before the expected timeout",
          actual: value,
          raw: value
        };
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
        return {
          status: "pass",
          reason: "The controlled slow fixture exceeded the expected iframe deadline",
          actual: { classification: "dnf", timeoutMs },
          metrics: { timeoutMs },
          raw: { classification: "dnf", timeoutMs, isolatedWorld: false, contextIsolation: "iframe" }
        };
      }
    } finally {
      session.close();
    }
  }

  private async performanceLoad(context: RuntimeContext): Promise<CheckObservation> {
    const session = this.openFixture(context, "performance.html");
    try {
      const readTimeout = Math.max(1, Math.floor(context.config.timeoutMs / 2) - 10);
      const firstValue = await session.read(context.definition.id, readTimeout, context.signal);
      const first = fixtureObservation(firstValue);
      session.reload();
      const secondValue = await session.read(context.definition.id, readTimeout, context.signal);
      const second = fixtureObservation(secondValue);
      const firstActual = isRecord(first.actual) ? first.actual : {};
      const secondActual = isRecord(second.actual) ? second.actual : {};
      const status = first.status === "unknown" || second.status === "unknown" ? "unknown"
        : first.status === "pass" && second.status === "pass" ? "pass"
          : first.status === "pass" || second.status === "pass" ? "partial" : "fail";
      return this.withMetrics(context, {
        status,
        actual: {
          ...secondActual,
          firstLoadMs: firstActual.loadMs ?? "unknown",
          secondLoadMs: secondActual.loadMs ?? "unknown"
        }
      }, {
        first: firstValue,
        second: secondValue,
        isolatedWorld: false,
        contextIsolation: "iframe"
      });
    } finally {
      session.close();
    }
  }

  private withMetrics(context: RuntimeContext, observation: CheckObservation, raw: unknown): CheckObservation {
    const actual = isRecord(observation.actual) ? observation.actual : {};
    const procedure = context.definition.procedure;
    let measured = observation;
    if (procedure === "performance-load") {
      const loadMs = numeric(actual.loadMs);
      const firstLoadMs = numeric(actual.firstLoadMs);
      const secondLoadMs = numeric(actual.secondLoadMs);
      const fcpMs = numeric(actual.fcpMs);
      const lcpMs = numeric(actual.lcpMs);
      measured = {
        ...observation,
        durationMs: typeof loadMs === "number" ? loadMs : observation.durationMs,
        metrics: { loadMs, firstLoadMs, secondLoadMs, fcpMs, lcpMs, cpu: "unknown", memory: "unknown" },
        unknownReasons: {
          ...(typeof firstLoadMs === "string" ? { firstLoadMs: "First load timing is unavailable" } : {}),
          ...(typeof secondLoadMs === "string" ? { secondLoadMs: "Second load timing is unavailable" } : {}),
          ...(typeof fcpMs === "string" ? { fcpMs: "FCP is not exposed for this clipped iframe" } : {}),
          ...(typeof lcpMs === "string" ? { lcpMs: "LCP is not exposed for this clipped iframe" } : {}),
          cpu: "Process CPU is not exposed to a static page",
          memory: "Process memory is not exposed to a static page"
        }
      };
    } else if (procedure === "performance-spa") {
      const routeMs = numeric(actual.routeMs);
      measured = {
        ...observation,
        durationMs: typeof routeMs === "number" ? routeMs : observation.durationMs,
        metrics: { routeMs }
      };
    } else if (procedure === "performance-resources") {
      const transferredBytes = numeric(actual.transferredBytes);
      const decodedBytes = numeric(actual.decodedBytes);
      measured = {
        ...observation,
        metrics: {
          transferredBytes,
          decodedBytes,
          resourceCount: numeric(actual.resourceCount),
          cpu: "unknown",
          memory: "unknown",
          throughput: "unknown"
        },
        unknownReasons: {
          cpu: "Process CPU is not exposed to a static page",
          memory: "Process memory is not exposed to a static page",
          throughput: "No standard throughput adapter is configured",
          ...(typeof transferredBytes === "string" ? { transferredBytes: "Resource timing did not expose nonzero transfer sizes" } : {}),
          ...(typeof decodedBytes === "string" ? { decodedBytes: "Resource timing did not expose nonzero decoded sizes" } : {})
        }
      };
    }
    return {
      ...measured,
      raw: isRecord(raw) && "first" in raw
        ? raw
        : { fixture: raw, isolatedWorld: false, contextIsolation: "iframe", proxyHooksMayAffectHarness: true }
    };
  }
}
