import { spawn } from "node:child_process";
import { hostname, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { resolveTargets } from "../core/config.js";
import {
  IDENTIFICATION_BODY_LIMIT,
  collectBrowserEvidence,
  identifyEngine,
  unknownIdentification
} from "../core/identification/index.js";
import type {
  EngineIdentification,
  IdentificationEvidence
} from "../core/identification/index.js";
import { fixtureObservation, unknownObservation } from "../core/observation.js";
import type {
  AxolotlConfig,
  CapabilityLevel,
  CheckObservation,
  ProcedureId,
  RunMetadata,
  Runtime,
  RuntimeContext
} from "../core/types.js";
import type { FixtureServers } from "./fixtures.js";
import { collectHttpIdentification, mergeIdentificationEvidence } from "./identification.js";
import { followRedirects, rawRequest } from "./http.js";
import type { RawRequestOptions, RawResponse } from "./http.js";

const PAGE_PROCEDURES = new Set<ProcedureId>([
  "dom-fidelity",
  "module-worker",
  "fetch-xhr",
  "forms-storage",
  "postmessage-history",
  "iframe-srcdoc",
  "service-worker",
  "wasm",
  "url-masking",
  "script-rewrite",
  "integrity",
  "blob-data",
  "http-cookies",
  "event-stream",
  "websocket",
  "download-upload",
  "streams-range",
  "redirect-meta-js",
  "iframe-origin",
  "iframe-sandbox",
  "iframe-top-opener",
  "iframe-postmessage",
  "iframe-storage",
  "security-origin",
  "security-cors",
  "security-service-worker-scope",
  "security-cache",
  "security-parser",
  "reliability-errors",
  "performance-load",
  "performance-spa",
  "performance-resources"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function headerValue(response: RawResponse, name: string): string | undefined {
  const value = response.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

function jsonBody(response: RawResponse): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(response.body);
    return isRecord(value) ? value : {};
  } catch {
    return {};
  }
}

function numeric(value: unknown): number | "unknown" {
  return typeof value === "number" && Number.isFinite(value) ? value : "unknown";
}

export class CliRuntime implements Runtime {
  readonly mode = "cli" as const;
  isolatedWorld = false;

  constructor(
    private readonly config: AxolotlConfig,
    private readonly fixtures: FixtureServers,
    private readonly browser: Browser | undefined,
    private readonly bootError: string | undefined
  ) {}

  async metadata(): Promise<RunMetadata> {
    let version = "unknown";
    if (this.browser) {
      try { version = this.browser.version(); } catch { version = "unknown"; }
    }
    const identifications: RunMetadata["identifications"] = {};
    for (const target of resolveTargets(this.config, "cli")) {
      // A web proxy is configured by url alone, so it counts as "native" and still needs a look.
      if (target.baselineFor || target.id === "native") continue;
      identifications[target.id] = await this.identify(target);
    }
    return {
      browser: this.browser ? "chromium" : "unknown",
      browserVersion: version,
      os: `${platform()} ${process.arch}`,
      host: hostname(),
      engineLabel: this.config.engineLabel ?? "unknown",
      engineVersion: this.config.engineVersion ?? "unknown",
      engineVersions: Object.fromEntries(this.config.targets.flatMap((target, index) =>
        target.engineVersion ? [[`target-${index + 1}`, target.engineVersion]] : []
      )),
      nodeVersion: process.version,
      mode: "cli",
      viewport: this.config.viewport,
      isolatedWorld: this.isolatedWorld,
      isolationReason: this.isolatedWorld
        ? "Chromium CDP isolated worlds read fixture result data; fixture producers remain in the page main world"
        : "No verified isolated world is available, so browser fixture measurements are unavailable",
      contextIsolation: "browser-context",
      contextIsolationReason: "Each browser fixture uses a fresh incognito context unless a check explicitly tests reuse",
      proxyHooksMayAffectHarness: this.config.targets.some((target) => Boolean(target.proxyUrl || target.adapter)),
      repositoryCommit: process.env.AXOLOTL_REPOSITORY_COMMIT ?? "unknown",
      identifications
    };
  }

  async capabilities(): Promise<Record<string, CapabilityLevel>> {
    return {
      browser: this.browser ? "available" : "unavailable",
      "raw-http": "available",
      "two-origins": "available",
      "leak-catcher": "available",
      "isolated-world": this.isolatedWorld ? "available" : "unavailable",
      tls: "limited"
    };
  }

  async execute(context: RuntimeContext): Promise<CheckObservation> {
    if (context.definition.scope === "external") return this.externalDocument(context);
    if (context.definition.procedure === "security-leak") return this.leakCheck(context);
    if (PAGE_PROCEDURES.has(context.definition.procedure)) return this.pageFixture(context);
    return this.httpFixture(context);
  }

  async close(): Promise<void> {
    await this.browser?.close();
  }

  private async identify(target: RuntimeContext["target"]): Promise<EngineIdentification> {
    const external = target.scope === "external";
    const base = external ? target.url : this.fixtures.primary;
    if (!base) return unknownIdentification("No target URL is available for engine identification");
    const requests: Array<[string, string]> = external
      ? [["rawHtml", base]]
      : [
          ["rawHtml", new URL("/fixtures/identification.html", base).href],
          ["rawJavascript", new URL("/fixtures/identification.js", base).href],
          ["rawStylesheet", new URL("/fixtures/identification.css", base).href]
        ];
    const sources: IdentificationEvidence[] = [];
    const proxyUrl = target.proxyUrl;
    if (proxyUrl) {
      for (const [bodyKey, url] of requests) {
        try {
          sources.push(await collectHttpIdentification(url, bodyKey, {
            proxyUrl,
            timeoutMs: this.config.timeoutMs,
            maxRedirects: this.config.maxRedirects
          }));
        } catch {
          sources.push({ collectionErrors: ["HTTP identification evidence was unavailable"] });
        }
      }
    } else {
      sources.push({ collectionErrors: ["Raw HTTP identification requires a configured forward proxy"] });
    }
    if (this.browser) {
      let browserContext: BrowserContext | undefined;
      try {
        browserContext = await this.contextFor(target);
        const page = await browserContext.newPage();
        await page.goto(requests[0]?.[1] ?? base, {
          waitUntil: "load",
          timeout: this.config.timeoutMs
        });
        const options = {
          fixtureBase: external ? null : new URL("/", base).href,
          timeoutMs: this.config.timeoutMs,
          bodyLimit: IDENTIFICATION_BODY_LIMIT
        };
        if (!external) {
          sources.push(await page.evaluate(collectBrowserEvidence, options));
        } else {
          // Web proxies put the site in a frame that appears after their service worker takes over.
          const deadline = Date.now() + Math.min(10000, this.config.timeoutMs);
          let frames: IdentificationEvidence[] = [];
          do {
            await page.waitForTimeout(500);
            frames = (await Promise.all(page.frames().map((frame) =>
              frame.evaluate(collectBrowserEvidence, options).catch(() => undefined)
            ))).filter((evidence): evidence is IdentificationEvidence => evidence !== undefined);
          } while (Date.now() < deadline && identifyEngine(mergeIdentificationEvidence(frames)).engine === "unknown");
          sources.push(...frames);
        }
      } catch {
        sources.push({ collectionErrors: ["Browser identification evidence was unavailable"] });
      } finally {
        await browserContext?.close().catch(() => undefined);
      }
    } else {
      sources.push({ collectionErrors: ["Browser identification evidence was unavailable"] });
    }
    return identifyEngine(mergeIdentificationEvidence(sources));
  }

  private async contextFor(target: RuntimeContext["target"]): Promise<BrowserContext> {
    if (!this.browser) throw new Error(this.bootError ?? "Browser is unavailable");
    let proxy: { server: string; username?: string; password?: string } | undefined;
    if (target.proxyUrl) {
      const url = new URL(target.proxyUrl);
      proxy = {
        server: url.origin,
        ...(url.username ? { username: decodeURIComponent(url.username) } : {}),
        ...(url.password ? { password: decodeURIComponent(url.password) } : {})
      };
    }
    return this.browser.newContext({
      viewport: this.config.viewport,
      proxy,
      serviceWorkers: "allow"
    });
  }

  private fixtureUrl(context: RuntimeContext, fixture = context.definition.fixture): URL {
    const base = context.target.url ?? this.fixtures.primary;
    const file = fixture.includes(".") ? fixture : `${fixture}.html`;
    const url = new URL(`/fixtures/${file}`, base);
    url.searchParams.set("probe", context.definition.procedure);
    if (["iframe-origin", "security-origin", "iframe-storage", "security-cache", "security-cors"].includes(context.definition.procedure)) {
      url.searchParams.set("secondary", this.fixtures.secondary);
    }
    if (context.definition.procedure === "security-leak") url.searchParams.set("catcher", this.fixtures.leakCatcher);
    return url;
  }

  // A redirect can swap the document mid-read, which destroys the isolated world. Read the new one.
  private async readFixtureResult(page: Page, id: string): Promise<unknown> {
    const deadline = Date.now() + this.config.timeoutMs;
    for (;;) {
      try {
        return await this.readDocumentResult(page, id);
      } catch (error) {
        if (Date.now() >= deadline || !/context|navigat/i.test(errorText(error))) throw error;
        await page.waitForLoadState("load");
      }
    }
  }

  private async readDocumentResult(page: Page, id: string): Promise<unknown> {
    if (!this.isolatedWorld) {
      return { status: "unknown", reason: "Chromium isolated-world measurement is unavailable" };
    }
    const session = await page.context().newCDPSession(page);
    try {
      const tree = await session.send("Page.getFrameTree");
      const world = await session.send("Page.createIsolatedWorld", {
        frameId: tree.frameTree.frame.id,
        worldName: `axolotl-${id}`
      });
      const waitMs = Math.max(1, this.config.timeoutMs - 50);
      const expression = `new Promise((resolve) => {
        const deadline = Date.now() + ${waitMs};
        const read = () => {
          const node = Array.from(document.querySelectorAll("script[data-axolotl-result]"))
            .find((candidate) => candidate.dataset.axolotlResult === ${JSON.stringify(id)});
          if (node) {
            try { resolve(JSON.parse(node.textContent || "null")); }
            catch (error) { resolve({ status: "fail", reason: String(error) }); }
            return;
          }
          if (Date.now() >= deadline) {
            resolve({ status: "unknown", reason: "Fixture result was not published before the deadline" });
            return;
          }
          setTimeout(read, 10);
        };
        read();
      })`;
      const evaluated = await session.send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
        contextId: world.executionContextId
      });
      if (evaluated.exceptionDetails) throw new Error("Isolated-world fixture evaluation failed");
      return evaluated.result.value as unknown;
    } finally {
      await session.detach();
    }
  }

  private performanceObservation(context: RuntimeContext, observation: CheckObservation): CheckObservation {
    const actual = isRecord(observation.actual) ? observation.actual : {};
    const procedure = context.definition.procedure;
    if (procedure === "performance-load") {
      const loadMs = numeric(actual.loadMs);
      const firstLoadMs = numeric(actual.firstLoadMs);
      const secondLoadMs = numeric(actual.secondLoadMs);
      const fcpMs = numeric(actual.fcpMs);
      const lcpMs = numeric(actual.lcpMs);
      return {
        ...observation,
        durationMs: typeof loadMs === "number" ? loadMs : undefined,
        metrics: { loadMs, firstLoadMs, secondLoadMs, fcpMs, lcpMs, cpu: "unknown", memory: "unknown" },
        unknownReasons: {
          ...(typeof firstLoadMs === "string" ? { firstLoadMs: "First load timing is unavailable" } : {}),
          ...(typeof secondLoadMs === "string" ? { secondLoadMs: "Second load timing is unavailable" } : {}),
          ...(typeof fcpMs === "string" ? { fcpMs: "FCP is not exposed for this fixture" } : {}),
          ...(typeof lcpMs === "string" ? { lcpMs: "LCP is not exposed for this fixture" } : {}),
          cpu: "Process CPU is not exposed by Playwright",
          memory: "Process memory is not exposed by Playwright"
        }
      };
    }
    if (procedure === "performance-spa") {
      const routeMs = numeric(actual.routeMs);
      return { ...observation, durationMs: typeof routeMs === "number" ? routeMs : undefined, metrics: { routeMs } };
    }
    if (procedure === "performance-resources") {
      return {
        ...observation,
        metrics: {
          transferredBytes: numeric(actual.transferredBytes),
          decodedBytes: numeric(actual.decodedBytes),
          resourceCount: numeric(actual.resourceCount),
          cpu: "unknown",
          memory: "unknown",
          throughput: "unknown"
        },
        unknownReasons: {
          cpu: "Process CPU is not exposed by the browser fixture",
          memory: "Process memory is not exposed by the browser fixture",
          throughput: "No standard throughput adapter is configured",
          ...(typeof numeric(actual.transferredBytes) === "string" ? {
            transferredBytes: "Resource timing did not expose nonzero transfer sizes for this fixture"
          } : {}),
          ...(typeof numeric(actual.decodedBytes) === "string" ? {
            decodedBytes: "Resource timing did not expose nonzero decoded sizes for this fixture"
          } : {})
        }
      };
    }
    return observation;
  }

  private async pageFixture(context: RuntimeContext): Promise<CheckObservation> {
    if (!this.browser) {
      return { status: "boot-fail", errorKind: "boot", reason: this.bootError ?? "Browser is unavailable" };
    }
    if (context.definition.procedure === "performance-load") return this.performanceLoad(context);
    if (context.definition.procedure === "redirect-meta-js") {
      const results: unknown[] = [];
      for (const fixture of ["meta-redirect.html", "js-redirect.html"]) {
        const browserContext = await this.contextFor(context.target);
        try {
          const page = await browserContext.newPage();
          await page.goto(this.fixtureUrl(context, fixture).href, { waitUntil: "load", timeout: this.config.timeoutMs });
          results.push(await this.readFixtureResult(page, context.definition.id));
        } finally {
          await browserContext.close();
        }
      }
      const values = results.map((value) => isRecord(value) && value.pass === true);
      return {
        status: values.every(Boolean) ? "pass" : values.some(Boolean) ? "partial" : "fail",
        actual: results,
        raw: results
      };
    }
    const browserContext = await this.contextFor(context.target);
    const pageErrors: string[] = [];
    try {
      const page = await browserContext.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      const response = await page.goto(this.fixtureUrl(context).href, { waitUntil: "load", timeout: this.config.timeoutMs });
      const value = await this.readFixtureResult(page, context.definition.id);
      const observation = fixtureObservation(value);
      const withMetrics = this.performanceObservation(context, observation);
      return {
        ...withMetrics,
        raw: {
          fixture: value,
          finalUrl: page.url(),
          httpStatus: response?.status(),
          pageErrors,
          isolatedWorld: this.isolatedWorld
        }
      };
    } catch (error) {
      return {
        status: error instanceof Error && error.name === "UnsupportedError" ? "unknown"
          : error instanceof Error && error.name === "TimeoutError" ? "dnf" : "fail",
        reason: errorText(error),
        raw: { pageErrors, finalUrl: pageUrl(browserContext) }
      };
    } finally {
      await browserContext.close();
    }
  }

  private async performanceLoad(context: RuntimeContext): Promise<CheckObservation> {
    const browserContext = await this.contextFor(context.target);
    const pageErrors: string[] = [];
    try {
      const page = await browserContext.newPage();
      page.on("pageerror", (error) => pageErrors.push(error.message));
      const firstResponse = await page.goto(this.fixtureUrl(context).href, {
        waitUntil: "load",
        timeout: this.config.timeoutMs
      });
      const firstValue = await this.readFixtureResult(page, context.definition.id);
      const secondResponse = await page.reload({ waitUntil: "load", timeout: this.config.timeoutMs });
      const secondValue = await this.readFixtureResult(page, context.definition.id);
      const first = fixtureObservation(firstValue);
      const second = fixtureObservation(secondValue);
      const firstActual = isRecord(first.actual) ? first.actual : {};
      const secondActual = isRecord(second.actual) ? second.actual : {};
      const observations = [first, second];
      const status = observations.some((item) => item.status === "unknown") ? "unknown"
        : observations.every((item) => item.status === "pass") ? "pass"
          : observations.some((item) => item.status === "pass") ? "partial" : "fail";
      return this.performanceObservation(context, {
        status,
        actual: {
          ...secondActual,
          firstLoadMs: firstActual.loadMs ?? "unknown",
          secondLoadMs: secondActual.loadMs ?? "unknown"
        },
        raw: {
          first: firstValue,
          second: secondValue,
          firstHttpStatus: firstResponse?.status(),
          secondHttpStatus: secondResponse?.status(),
          finalUrl: page.url(),
          pageErrors,
          isolatedWorld: this.isolatedWorld
        }
      });
    } catch (error) {
      return {
        status: error instanceof Error && error.name === "UnsupportedError" ? "unknown"
          : error instanceof Error && error.name === "TimeoutError" ? "dnf" : "fail",
        reason: errorText(error),
        raw: { pageErrors, finalUrl: pageUrl(browserContext) }
      };
    } finally {
      await browserContext.close();
    }
  }

  private async leakCheck(context: RuntimeContext): Promise<CheckObservation> {
    const before = this.fixtures.leakEvents().length;
    const pageResult = await this.pageFixture(context);
    let events: Array<Record<string, unknown>> = [];
    try {
      const response = await rawRequest(`${this.fixtures.leakCatcher}/events`, { timeoutMs: this.config.timeoutMs });
      const parsed: unknown = JSON.parse(response.body);
      if (Array.isArray(parsed)) events = parsed.filter(isRecord);
    } catch (error) {
      return unknownObservation(`Leak catcher could not be read: ${errorText(error)}`);
    }
    const reachedCatcher = events.length > before;
    const native = context.target.kind === "native";
    // A forward proxy relays the probe like any request, so arrival does not prove a bypass.
    const relayed = !native && reachedCatcher && Boolean(context.target.proxyUrl);
    const pass = native ? reachedCatcher : !reachedCatcher;
    return {
      status: pageResult.status === "unknown" || relayed ? "unknown" : pass ? "pass" : "fail",
      actual: {
        ...((isRecord(pageResult.actual) ? pageResult.actual : {})),
        reachedCatcher,
        expectedReach: native,
        catcherEvents: events.slice(before)
      },
      reason: native
        ? "Native direct networking is the reference observation"
        : relayed ? "The catcher cannot tell a request relayed by a forward proxy from a direct one"
        : reachedCatcher ? "A direct request bypassed the proxied browsing context" : "No direct request reached the controlled catcher",
      raw: { page: pageResult.raw, events: events.slice(before) }
    };
  }

  private async httpFixture(context: RuntimeContext): Promise<CheckObservation> {
    const procedure = context.definition.procedure;
    const primary = this.fixtures.primary;
    const secondary = this.fixtures.secondary;
    const timeoutMs = this.config.timeoutMs;
    const raw = (url: string, options: RawRequestOptions = {}) => rawRequest(url, {
      ...options,
      timeoutMs: options.timeoutMs ?? timeoutMs,
      proxyUrl: context.target.proxyUrl
    });
    const redirects = (url: string, options: RawRequestOptions & { maxRedirects?: number } = {}) => followRedirects(url, {
      ...options,
      timeoutMs: options.timeoutMs ?? timeoutMs,
      proxyUrl: context.target.proxyUrl
    });
    try {
      if (procedure === "redirect-status" || procedure === "redirect-method") {
        const codes = [301, 302, 303, 307, 308];
        const actual = [];
        for (const code of codes) {
          const path = procedure === "redirect-status" ? `/redirect/status/${code}` : `/redirect/method?status=${code}`;
          const result = await redirects(`${primary}${path}`, {
            method: "POST",
            body: "fixture-body",
            headers: { "Content-Type": "text/plain" },
            maxRedirects: this.config.maxRedirects,
            timeoutMs
          });
          const echo = jsonBody(result.response);
          const expectedMethod = [301, 302, 303].includes(code) ? "GET" : "POST";
          actual.push({ code, status: result.response.status, method: echo.method, body: echo.body, chain: result.chain.length });
          if (result.response.status !== 200 || echo.method !== expectedMethod || (expectedMethod === "POST" && echo.body !== "fixture-body")) {
            return { status: "fail", actual, raw: result.chain };
          }
        }
        return { status: "pass", actual, raw: actual };
      }
      if (procedure === "redirect-relative") {
        const result = await redirects(`${primary}/redirect/relative`, { maxRedirects: this.config.maxRedirects, timeoutMs });
        const pass = result.response.url.includes("/fixtures/redirect-destination.html?from=relative") && result.chain.length === 2;
        return { status: pass ? "pass" : "fail", actual: { url: result.response.url, hops: result.chain.length }, raw: result.chain };
      }
      if (procedure === "redirect-cross-origin") {
        const result = await redirects(`${primary}/redirect/cross`, { maxRedirects: this.config.maxRedirects, timeoutMs });
        const pass = result.response.url.startsWith(secondary) && result.chain.length === 2;
        return { status: pass ? "pass" : "fail", actual: { url: result.response.url, expectedOrigin: secondary }, raw: result.chain };
      }
      if (procedure === "redirect-loop") {
        const result = await redirects(`${primary}/redirect/loop`, { maxRedirects: this.config.maxRedirects, timeoutMs });
        const pass = result.status === "dnf" && result.chain.length === this.config.maxRedirects + 1;
        return { status: pass ? "pass" : "fail", actual: { hops: result.chain.length, maxRedirects: this.config.maxRedirects, reason: result.reason }, raw: result.chain };
      }
      if (procedure === "redirect-fragment") {
        const result = await redirects(`${primary}/redirect/fragment`, { maxRedirects: this.config.maxRedirects, timeoutMs });
        const pass = result.response.url.endsWith("#section");
        return { status: pass ? "pass" : "fail", actual: { url: result.response.url }, raw: result.chain };
      }
      if (procedure === "redirect-headers") {
        const result = await redirects(`${primary}/redirect/headers`, {
          headers: {
            Authorization: "Bearer fixture-token",
            Cookie: "fixture_cookie=fixture-value",
            Origin: primary,
            Referer: `${primary}/fixtures/start`
          },
          maxRedirects: this.config.maxRedirects,
          timeoutMs
        });
        const echo = jsonBody(result.response);
        const headers = isRecord(echo.headers) ? echo.headers : {};
        const pass = result.response.url.startsWith(secondary) && headers.authorization === undefined && headers.cookie === undefined;
        return {
          status: pass ? "pass" : "fail",
          actual: { url: result.response.url, headers, referer: headers.referer, origin: headers.origin },
          raw: result.chain,
          unknownReasons: { tls: "No TLS fixture is configured for this local run" },
          metrics: { tls: "unknown" }
        };
      }
      if (procedure === "iframe-csp-xfo") {
        const frame = await raw(`${primary}/headers/frame`, { timeoutMs });
        const xfo = await raw(`${primary}/headers/xfo`, { timeoutMs });
        const pass = (headerValue(frame, "content-security-policy") ?? "").includes("frame-ancestors 'self'") && headerValue(xfo, "x-frame-options") === "DENY";
        return { status: pass ? "pass" : "fail", actual: { frameHeaders: frame.headers, xfoHeaders: xfo.headers }, raw: [frame, xfo] };
      }
      if (procedure === "security-headers") {
        const response = await raw(`${primary}/headers`, { timeoutMs });
        const pass = headerValue(response, "cross-origin-opener-policy") === "same-origin" && headerValue(response, "cross-origin-embedder-policy") === "require-corp" && (headerValue(response, "content-security-policy") ?? "").includes("default-src 'self'");
        return { status: pass ? "pass" : "fail", actual: response.headers, raw: response, metrics: { tls: "unknown" }, unknownReasons: { tls: "No TLS fixture is configured" } };
      }
      if (procedure === "reliability-timeout") {
        const boundedTimeout = Math.max(1, Math.min(150, Math.floor(timeoutMs / 2)));
        // A proxy that never answers must not pass, so the route has to work without the delay first.
        const reachable = await raw(`${primary}/slow?delay=0`);
        if (reachable.status !== 200) return { status: "fail", reason: "The slow fixture route is unreachable", actual: { status: reachable.status } };
        try {
          const response = await raw(`${primary}/slow?delay=500`, { timeoutMs: boundedTimeout });
          return { status: "fail", reason: "Slow fixture completed before the timeout", actual: { status: response.status, timeoutMs: boundedTimeout } };
        } catch (error) {
          if (error instanceof Error && error.name === "TimeoutError") {
            return {
              status: "pass",
              reason: "The controlled slow fixture exceeded the expected timeout",
              actual: { classification: "dnf", timeoutMs: boundedTimeout },
              metrics: { timeoutMs: boundedTimeout },
              raw: { classification: "dnf", error: error.message }
            };
          }
          return { status: "fail", reason: errorText(error) };
        }
      }
      if (procedure === "reliability-retry-partial") {
        const key = `${context.target.id}-${context.iteration}`;
        const first = await raw(`${primary}/retry?key=${key}`, { timeoutMs });
        const second = await raw(`${primary}/retry?key=${key}`, { timeoutMs });
        let partial = "not-observed";
        try {
          const response = await raw(`${primary}/partial`, { timeoutMs });
          partial = response.body.length < 100 ? "truncated" : "complete";
        } catch (error) {
          partial = errorText(error);
        }
        const pass = first.status === 503 && second.status === 200 && second.body === "retry-ok" && partial !== "complete";
        return { status: pass ? "pass" : "fail", actual: { first: first.status, second: second.status, secondBody: second.body, partial }, raw: { first, second, partial } };
      }
      if (procedure === "reliability-classification") {
        const response = await raw(`${primary}/challenge`, { timeoutMs });
        const challenge = response.status === 403 && headerValue(response, "x-axolotl-challenge") === "controlled";
        return { status: challenge ? "challenge" : "fail", actual: { status: response.status, body: response.body, headers: response.headers }, raw: response };
      }
      return unknownObservation(`No CLI procedure is registered for ${procedure}`);
    } catch (error) {
      const unsupported = error instanceof Error && error.name === "UnsupportedError";
      const timeout = error instanceof Error && error.name === "TimeoutError";
      return {
        status: unsupported ? "unknown" : timeout ? "dnf" : "fail",
        errorKind: timeout ? "timeout" : undefined,
        reason: errorText(error),
        raw: { error: errorText(error) }
      };
    }
  }

  private async externalDocument(context: RuntimeContext): Promise<CheckObservation> {
    if (!context.target.url) return unknownObservation("No user configured external URL was supplied");
    if (!this.browser) return { status: "boot-fail", errorKind: "boot", reason: this.bootError ?? "Browser is unavailable" };
    const browserContext = await this.contextFor(context.target);
    try {
      const page = await browserContext.newPage();
      const response = await page.goto(context.target.url, { waitUntil: "domcontentloaded", timeout: this.config.timeoutMs });
      const status = response?.status() ?? 0;
      const title = await page.title();
      const challenge = [401, 403, 429].includes(status);
      return {
        status: challenge ? "challenge" : status >= 200 && status < 400 ? "pass" : "fail",
        actual: { status, title, finalUrl: page.url() },
        reason: challenge ? "Challenge or access restriction reported separately; no bypass attempted" : undefined,
        raw: { status, title, finalUrl: page.url() }
      };
    } catch (error) {
      return { status: "fail", reason: errorText(error), raw: { error: errorText(error) } };
    } finally {
      await browserContext.close();
    }
  }
}

function pageUrl(context: BrowserContext): string {
  return context.pages().map((page) => page.url()).join(", ");
}

async function verifyIsolatedWorld(browser: Browser): Promise<boolean> {
  const page = await browser.newPage();
  try {
    const session = await page.context().newCDPSession(page);
    const tree = await session.send("Page.getFrameTree");
    const world = await session.send("Page.createIsolatedWorld", {
      frameId: tree.frameTree.frame.id,
      worldName: "axolotl-verification"
    });
    const evaluated = await session.send("Runtime.evaluate", {
      expression: "location.href",
      returnByValue: true,
      contextId: world.executionContextId
    });
    await session.detach();
    return evaluated.result.value === "about:blank";
  } catch {
    return false;
  } finally {
    await page.close();
  }
}

async function installChromium(): Promise<void> {
  const cli = fileURLToPath(new URL("../../node_modules/playwright/cli.js", import.meta.url));
  console.error("Chromium is missing. Installing the browser pinned by Playwright");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [cli, "install", "chromium"], { stdio: "inherit" });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`Playwright browser install failed with code ${code ?? "unknown"} and signal ${signal ?? "none"}`));
    });
  });
}

async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true, args: ["--proxy-bypass-list=<-loopback>"] });
  } catch (error) {
    if (!errorText(error).toLowerCase().includes("executable doesn't exist")) throw error;
    await installChromium();
    return chromium.launch({ headless: true, args: ["--proxy-bypass-list=<-loopback>"] });
  }
}

export async function createCliRuntime(config: AxolotlConfig, fixtures: FixtureServers): Promise<CliRuntime> {
  let browser: Browser | undefined;
  let bootError: string | undefined;
  try {
    browser = await launchChromium();
  } catch (error) {
    bootError = errorText(error);
  }
  const runtime = new CliRuntime(config, fixtures, browser, bootError);
  if (browser) runtime.isolatedWorld = await verifyIsolatedWorld(browser);
  return runtime;
}
