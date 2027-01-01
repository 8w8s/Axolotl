import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { Browser, BrowserContext, Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { serveWebDirectory } from "../src/cli/serve.js";
import type { LocalWebServer } from "../src/cli/serve.js";
import { collectBrowserEvidence } from "../src/core/identification/index.js";
import type { BenchmarkResult } from "../src/core/types.js";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
let outputRoot: string;
let server: LocalWebServer;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let pageErrors: string[];

beforeAll(async () => {
  outputRoot = await mkdtemp(join(tmpdir(), "axolotl-hosted-"));
  await build({
    root: projectRoot,
    configFile: join(projectRoot, "vite.config.ts"),
    logLevel: "error",
    build: { outDir: join(outputRoot, "Axolotl"), emptyOutDir: true }
  });
  server = await serveWebDirectory(outputRoot, 0);
  browser = await chromium.launch({ headless: true });
}, 180000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (outputRoot) await rm(outputRoot, { recursive: true, force: true });
});

async function waitForHome(): Promise<void> {
  await page.waitForFunction(() => Boolean(customElements.get("m3e-shape") && customElements.get("m3e-dialog") &&
    customElements.get("m3e-nav-rail") && customElements.get("m3e-filter-chip")));
}

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  page = await context.newPage();
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${server.url}/Axolotl/`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await waitForHome();
});

afterEach(async () => {
  await context?.close();
});

type HomePreset = "quick" | "full";

async function startPreset(preset: HomePreset): Promise<void> {
  await page.locator(`#preset m3e-filter-chip[value="${preset}"]`).click();
  await page.click("#start-shape");
  await page.click("#consent-button");
}

async function waitForScore(timeout = 120000): Promise<void> {
  await page.waitForSelector('#home[data-state="done"]', { timeout });
}

function stored(key: string): Promise<string | null> {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

function unexpectedErrors(): string[] {
  return pageErrors.filter((message) => !message.includes("fixture-error") && !message.includes("fixture-rejection"));
}

describe("hosted static app", () => {
  it("starts nothing until consent is given", async () => {
    expect(page.url()).toContain("/Axolotl/");
    expect(await page.locator("#view-nav [data-view]").evaluateAll((items) => items.map((item) => item.textContent?.trim()))).toEqual(["Home", "Results", "Leaderboard"]);
    await page.click("#start-shape");
    await page.waitForSelector("#consent-button", { state: "visible" });
    expect(await page.locator("#shape").getAttribute("name")).toBe("4-sided-cookie");
    expect(await page.locator(".axolotl-fixture-host").count()).toBe(0);
    await page.click("#decline-button");
    await page.waitForSelector('#home[data-state="idle"]');
    await page.keyboard.press("Escape");
    expect(await stored("axolotl.results.v1")).toBeNull();
    expect(unexpectedErrors()).toEqual([]);
  });

  it("moves navigation to a bottom bar on phones and back", async () => {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 360, height: 700 });
    await page.click('#view-bar [data-view="leaderboard"]');
    expect(await page.locator('[data-view-panel="leaderboard"]').isVisible()).toBe(true);
    expect(await page.locator("#view-nav").isVisible()).toBe(false);
    await page.click('#view-bar [data-view="home"]');
    await page.setViewportSize(size);
    await page.waitForSelector('#view-nav [data-view="home"][selected]');
    expect(await page.locator("#view-nav [data-view]").count()).toBe(3);
  });

  it("keeps exactly one variant selected", async () => {
    const chip = page.locator('#preset m3e-filter-chip[value="quick"]');
    await chip.click();
    await chip.click();
    expect(await chip.getAttribute("aria-checked")).toBe("true");
    await page.locator('#preset m3e-filter-chip[value="full"]').click();
    expect(await chip.getAttribute("aria-checked")).toBe("false");
  });

  it("shows the score in the shape and ranks it on the local leaderboard", async () => {
    await startPreset("quick");
    await waitForScore();
    expect(await page.locator("#score").textContent()).toMatch(/^\d+out of 100$/);
    expect(await page.locator("#summary .verdict").textContent()).toContain("normal Chrome on");
    expect(await page.locator("#summary m3e-expansion-panel").count()).toBe(2);
    await page.click('[data-view="leaderboard"]');
    expect(await page.locator("#leaderboard-content m3e-card").count()).toBe(1);
  }, 180000);

  it("runs every hosted registry entry and exports four redacted formats", async () => {
    const app = page.url();
    await page.goto("about:blank");
    await page.goto(app, { waitUntil: "load" });
    await startPreset("full");
    await waitForScore(240000);
    await page.click('[data-view="results"]');
    expect(await page.locator(".category-result").count()).toBe(6);
    const result = JSON.parse((await stored("axolotl.results.v1")) ?? "null") as BenchmarkResult;
    expect(result.mode).toBe("hosted");
    expect(result.composite).toBeNull();
    expect(result.config.label).toBe("full-local");
    expect(result.config.iterations).toBe(3);
    expect(result.config.timeoutMs).toBe(15000);
    expect(result.config.suites).toEqual(["fidelity", "redirects", "iframes", "security", "reliability", "performance"]);
    expect(result.config.targets).toEqual([]);
    expect(result.config.externalTargets).toBe(false);
    expect(result.metadata.isolatedWorld).toBe(false);
    expect(result.metadata.contextIsolation).toBe("iframe");
    expect(result.metadata.proxyHooksMayAffectHarness).toBe(true);
    expect(result.metadata.identifications.current?.engine).toBe("unknown");
    expect(result.checks).toHaveLength(135);
    expect(result.checks.find((check) => check.id === "fidelity-dom")?.status).toBe("pass");
    expect(result.checks.find((check) => check.id === "redirect-meta-js")?.status).toBe("pass");
    expect(result.checks.find((check) => check.id === "reliability-timeout")?.status).toBe("pass");
    expect(result.checks.find((check) => check.id === "reliability-timeout")?.actual).toMatchObject({ classification: "dnf" });
    expect(result.checks.find((check) => check.id === "reliability-classification")?.status).toBe("challenge");
    expect(result.checks.find((check) => check.id === "fidelity-websocket")?.status).toBe("unknown");
    expect(result.checks.find((check) => check.id === "security-leak")?.status).toBe("unknown");
    expect(result.checks.find((check) => check.id === "performance-load")?.metrics.firstLoadMs).toEqual(expect.any(Number));
    expect(result.checks.find((check) => check.id === "performance-load")?.metrics.secondLoadMs).toEqual(expect.any(Number));
    expect(result.checks.find((check) => check.id === "performance-resources")?.metrics.cpu).toBe("unknown");

    // fixtures rewind their pushState, so one Back leaves the app
    await page.goBack();
    expect(page.url()).toBe("about:blank");
    await page.goForward({ waitUntil: "load" });
    await page.click('[data-view="results"]');

    const reasons = await page.locator("#results-content .issue-heading strong").allTextContents();
    expect(new Set(reasons).size).toBeLessThanOrEqual(reasons.length);
    expect(reasons.length).toBeLessThan(result.checks.filter((check) => check.status !== "pass").length);

    const saved = await stored("axolotl.results.v1");
    expect(saved).not.toContain("axolotl_fixture=cookie-ok");
    expect(saved).not.toContain("frame_cookie=cookie-ok");

    const downloads = [
      ["#download-summary", "axolotl-summary.json"],
      ["#download-json", "axolotl-results.json"],
      ["#download-jsonl", "axolotl-runs.jsonl"],
      ["#download-csv", "axolotl-results.csv"],
      ["#download-markdown", "axolotl-results.md"]
    ] as const;
    for (const [selector, filename] of downloads) {
      const pending = page.waitForEvent("download");
      await page.click(selector);
      const download = await pending;
      expect(download.suggestedFilename()).toBe(filename);
      const path = await download.path();
      if (!path) throw new Error(`No download path for ${filename}`);
      const content = await readFile(path, "utf8");
      expect(content.length).toBeGreaterThan(20);
      expect(content).not.toContain("axolotl_fixture=cookie-ok");
      if (filename.endsWith(".json")) expect(JSON.parse(content).runId).toBe(result.runId);
      if (filename.endsWith(".jsonl")) expect(content.trim().split("\n")).toHaveLength(135);
      if (filename.endsWith(".csv")) expect(content.startsWith("run_id,config_hash,check_id")).toBe(true);
      if (filename.endsWith(".md")) expect(content).toContain("# Axolotl results");
    }

    await page.click("#clear-results");
    await page.click("#clear-confirm");
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])');
    expect(await stored("axolotl.results.v1")).toBeNull();
    expect(await stored("axolotl.leaderboard.v1")).toBeNull();
    expect(await page.locator("#results-content").textContent()).toContain("No completed run");
    expect(unexpectedErrors()).toEqual([]);
  }, 300000);

  it("resolves identification fixtures from the hosted subpath", async () => {
    const paths: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.includes("/fixtures/identification.")) paths.push(url.pathname);
    });
    await startPreset("quick");
    await waitForScore();
    expect(paths.sort()).toEqual([
      "/Axolotl/fixtures/identification.css",
      "/Axolotl/fixtures/identification.html",
      "/Axolotl/fixtures/identification.js"
    ]);
  });

  it("reports identification fixture HTTP errors as unavailable evidence", async () => {
    await page.route("**/Axolotl/fixtures/identification.js", (route) => route.fulfill({
      status: 404,
      contentType: "text/plain",
      body: "Fixture missing"
    }));
    await startPreset("quick");
    await waitForScore();
    const result = JSON.parse((await stored("axolotl.results.v1")) ?? "null") as BenchmarkResult;
    expect(result.metadata.identifications.current?.reason).toContain("Some evidence was unavailable");
  });

  it("bounds streamed identification reads inside Chromium", async () => {
    await page.evaluate(() => {
      const probeWindow = window as typeof window & { __axolotlStreamPulls?: number };
      probeWindow.__axolotlStreamPulls = 0;
      window.fetch = () => {
        const chunks = ["abcd", "efgh", "ijkl"];
        let index = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            const chunk = chunks[index];
            index += 1;
            probeWindow.__axolotlStreamPulls = (probeWindow.__axolotlStreamPulls ?? 0) + 1;
            if (chunk === undefined) {
              controller.close();
              return;
            }
            controller.enqueue(new TextEncoder().encode(chunk));
          }
        }, { highWaterMark: 0 });
        return Promise.resolve(new Response(stream, { status: 200 }));
      };
    });
    const evidence = await page.evaluate(collectBrowserEvidence, {
      fixtureBase: "https://identification.invalid/",
      timeoutMs: 1000,
      bodyLimit: 4
    });
    const pulls = await page.evaluate(() => {
      const probeWindow = window as typeof window & { __axolotlStreamPulls?: number };
      return probeWindow.__axolotlStreamPulls;
    });
    expect(evidence.collectionErrors).toEqual([]);
    expect(Object.values(evidence.bodies ?? {})).toEqual(["abcd", "abcd", "abcd"]);
    expect(pulls).toBe(3);
  });

  it("cancels without saving an incomplete result", async () => {
    await startPreset("full");
    await page.click("#cancel-button");
    await page.waitForSelector('#home[data-state="idle"]');
    expect(await page.locator("#home-message").textContent()).toContain("Run cancelled");
    await page.waitForFunction(() => document.querySelectorAll(".axolotl-fixture-host").length === 0);
    expect(await stored("axolotl.results.v1")).toBeNull();
    expect(unexpectedErrors()).toEqual([]);
  });

  it("fits a 320px screen and starts from the keyboard", async () => {
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.locator("#start-shape").focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector("#consent-button", { state: "visible" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
});

describe("hosted timeout check", () => {
  it("does not pass when the slow fixture never loads", async () => {
    await page.route("**/fixtures/slow.html*", (route) => route.abort());
    await startPreset("quick");
    await waitForScore();
    const stored = await page.evaluate(() => localStorage.getItem("axolotl.results.v1"));
    const result = JSON.parse(stored ?? "null") as BenchmarkResult;
    expect(result.checks.find((check) => check.id === "reliability-timeout")?.status).toBe("dnf");
  }, 180000);
});
