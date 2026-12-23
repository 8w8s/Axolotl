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

beforeEach(async () => {
  context = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  page = await context.newPage();
  pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${server.url}/Axolotl/`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => Boolean(customElements.get("m3e-theme") && customElements.get("m3e-button") && customElements.get("m3e-app-bar") && customElements.get("m3e-shape") && customElements.get("m3e-filter-chip-set") && customElements.get("m3e-icon")));
});

afterEach(async () => {
  await context?.close();
});

type HomePreset = "quick" | "full";

async function waitForPreset(preset: HomePreset): Promise<void> {
  await page.waitForFunction((value) => {
    const choice = document.querySelector<HTMLElementTagNameMap["m3e-filter-chip-set"]>("#preset-chips");
    const selected = Array.from(document.querySelectorAll("m3e-filter-chip")).filter((chip) => chip.hasAttribute("selected"));
    return choice?.value === value && selected.length === 1 && selected[0]?.getAttribute("value") === value;
  }, preset);
}

async function choosePreset(preset: HomePreset): Promise<void> {
  await page.locator(`#preset-chips m3e-filter-chip[value="${preset}"]`).click();
  await waitForPreset(preset);
}

async function reviewPreset(preset: HomePreset): Promise<void> {
  await choosePreset(preset);
  await page.click("#review-button");
  await page.waitForSelector('[data-view-panel="consent"]:not([hidden])');
}

async function startPreset(preset: HomePreset): Promise<void> {
  await reviewPreset(preset);
  await page.check("#consent");
  await page.click("#start-button");
}

async function rawResult(): Promise<BenchmarkResult> {
  await page.click("#inspect-raw");
  await page.waitForSelector('[data-view-panel="raw"]:not([hidden])');
  const text = await page.locator("#raw-json").textContent();
  if (!text) throw new Error("Raw result JSON was empty");
  return JSON.parse(text) as BenchmarkResult;
}

function unexpectedErrors(): string[] {
  return pageErrors.filter((message) => !message.includes("fixture-error") && !message.includes("fixture-rejection"));
}

describe("hosted static app", () => {
  it("loads the requested Home from a project subpath and requires review and consent", async () => {
    expect(page.url()).toContain("/Axolotl/");
    expect(await page.locator("h1").textContent()).toBe("Run the benchmark");
    expect(await page.locator("h1").getAttribute("class")).toBe("visually-hidden");
    expect(await page.locator("#app-bar").evaluate((element) => element.tagName)).toBe("M3E-APP-BAR");
    expect(await page.locator("#app-bar [slot=\"title\"]").textContent()).toBe("Axolotl");
    expect(await page.locator("#app-bar [slot=\"leading\"]").count()).toBe(1);
    expect(await page.locator("#app-bar [slot=\"trailing\"], #app-bar [slot=\"subtitle\"]").count()).toBe(0);
    expect(await page.locator("#view-nav").isVisible()).toBe(false);
    expect(await page.locator(".home-launcher > *").count()).toBe(2);
    expect(await page.locator("#review-button").evaluate((element) => element.tagName)).toBe("BUTTON");
    expect(await page.locator("#review-button m3e-shape").getAttribute("name")).toBe("soft-burst");
    expect(await page.locator("#review-button m3e-icon").getAttribute("name")).toBe("start");
    expect(await page.locator("#preset-chips").evaluate((element) => element.tagName)).toBe("M3E-FILTER-CHIP-SET");
    expect(await page.locator("#preset-chips").getAttribute("multi")).toBeNull();
    expect(await page.locator("#preset-chips m3e-filter-chip").evaluateAll((chips) => chips.map((chip) => chip.textContent?.trim()))).toEqual(["Short", "Full"]);
    expect(await page.locator("#preset-chips m3e-filter-chip[selected]").evaluateAll((chips) => chips.map((chip) => chip.getAttribute("value")))).toEqual(["quick"]);
    for (const selector of ["#advanced-settings", "#preset-autocomplete", ".context-label", ".intro", "footer", "m3e-fab", "m3e-autocomplete"]) {
      expect(await page.locator(selector).count()).toBe(0);
    }
    expect(await page.locator("body").textContent()).not.toContain("Local only. No telemetry or accounts.");
    expect(await page.locator("body").textContent()).not.toContain("Context:");
    const resources = await page.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name));
    expect(resources.some((resource) => resource.includes("/Axolotl/assets/"))).toBe(true);
    expect(await page.evaluate(() => document.fonts.check('16px "Google Sans Flex"'))).toBe(true);

    await reviewPreset("quick");
    expect(await page.locator("#view-nav").isVisible()).toBe(true);
    expect(await page.locator("#capability-disclosure").getAttribute("open")).toBeNull();
    expect(await page.locator("#consent-details").getAttribute("open")).toBeNull();
    const matrix = await page.locator("#capability-matrix").textContent();
    expect(matrix).toContain("Fidelity and compatibility");
    expect(matrix).toContain("Controlled leak catcher");
    expect(matrix).toContain("unavailable");
    await page.click("#start-button");
    expect(await page.locator("#consent-error").isVisible()).toBe(true);
    expect(await page.locator(".axolotl-fixture-host").count()).toBe(0);
    expect(pageErrors).toEqual([]);
  });

  it("centers the launcher and renders the registered start icon with visible focus", async () => {
    await page.waitForFunction(() => document.querySelector("#review-button m3e-icon")?.shadowRoot?.querySelector("svg path")?.getAttribute("d")?.includes("M80-240"));
    const layout = await page.evaluate(() => {
      const main = document.querySelector("main")?.getBoundingClientRect();
      const form = document.querySelector("#config-form")?.getBoundingClientRect();
      const shape = document.querySelector(".start-shape")?.getBoundingClientRect();
      const chips = document.querySelector("#preset-chips")?.getBoundingClientRect();
      if (!main || !form || !shape || !chips) throw new Error("Home layout was incomplete");
      return {
        mainX: main.x + main.width / 2,
        mainY: main.y + main.height / 2,
        formX: form.x + form.width / 2,
        formY: form.y + form.height / 2,
        shapeWidth: shape.width,
        shapeHeight: shape.height,
        shapeBottom: shape.bottom,
        chipsTop: chips.top
      };
    });
    expect(Math.abs(layout.mainX - layout.formX)).toBeLessThan(1);
    expect(Math.abs(layout.mainY - layout.formY)).toBeLessThan(1);
    expect(layout.shapeWidth).toBe(96);
    expect(layout.shapeHeight).toBe(96);
    expect(layout.chipsTop).toBeGreaterThanOrEqual(layout.shapeBottom);
    const iconPath = await page.locator("#review-button m3e-icon").evaluate((icon) => icon.shadowRoot?.querySelector("svg path")?.getAttribute("d"));
    expect(iconPath).toContain("M80-240v-480h80v480H80Z");
    await page.locator("#review-button").focus();
    expect(await page.locator("#review-button").evaluate((button) => ({
      focusVisible: button.matches(":focus-visible"),
      outline: getComputedStyle(button).outlineStyle,
      width: getComputedStyle(button).outlineWidth
    }))).toEqual({ focusVisible: true, outline: "solid", width: "3px" });
    await page.locator('#preset-chips m3e-filter-chip[value="full"]').focus();
    expect(await page.locator('#preset-chips m3e-filter-chip[value="full"]').evaluate((chip) => getComputedStyle(chip).outlineStyle)).toBe("none");
  });

  it("keeps exactly one preset selected when chips are clicked repeatedly", async () => {
    await choosePreset("full");
    expect(await page.locator("#preset-chips").evaluate((choice: HTMLElementTagNameMap["m3e-filter-chip-set"]) => choice.value)).toBe("full");
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Full test");
    await choosePreset("full");
    expect(await page.locator("#preset-chips m3e-filter-chip[selected]").count()).toBe(1);
    expect(await page.locator("#preset-chips m3e-filter-chip[selected]").getAttribute("value")).toBe("full");
    await choosePreset("quick");
    expect(await page.locator("#preset-chips m3e-filter-chip[selected]").count()).toBe(1);
    expect(await page.locator("#preset-chips m3e-filter-chip[selected]").getAttribute("value")).toBe("quick");
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Short test");
  });

  it("selects Short and Full by pointer and keyboard with the exact preset configuration", async () => {
    expect(await page.locator("#preset-chips m3e-filter-chip").evaluateAll((chips) => chips.map((chip) => chip.getAttribute("value")))).toEqual(["quick", "full"]);
    await reviewPreset("full");
    expect(await page.locator("#consent-run-summary").textContent()).toBe("full-local: 3 iterations, 6 suites, 15000 ms timeout. Bundled fixtures only.");
    await page.click("#back-configure");
    await choosePreset("quick");
    await page.locator('#preset-chips m3e-filter-chip[value="quick"]').focus();
    await page.keyboard.press("ArrowRight");
    await waitForPreset("full");
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Full test");
    await page.keyboard.press("ArrowLeft");
    await waitForPreset("quick");
    await page.locator('#preset-chips m3e-filter-chip[value="full"]').focus();
    await page.keyboard.press("Space");
    await waitForPreset("full");
    await page.keyboard.press("Space");
    await waitForPreset("full");
    await page.click("#review-button");
    await page.waitForSelector('[data-view-panel="consent"]:not([hidden])');
    expect(await page.locator("#consent-run-summary").textContent()).toContain("full-local: 3 iterations, 6 suites, 15000 ms timeout.");
    await page.click("#back-configure");
    await reviewPreset("quick");
    expect(await page.locator("#consent-run-summary").textContent()).toBe("quick-local: 1 iterations, 2 suites, 5000 ms timeout. Bundled fixtures only.");
  });

  it("runs every hosted registry entry and exports four redacted formats", async () => {
    await startPreset("full");
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])', { timeout: 240000 });
    expect(await page.locator(".category-result").count()).toBe(6);
    expect(await page.locator(".category-result .result-details").first().getAttribute("open")).toBeNull();
    expect(await page.locator(".identification-results").getAttribute("open")).toBeNull();
    expect(await page.locator(".issue-list").getAttribute("open")).toBeNull();
    expect(await page.locator("#results-content").textContent()).toContain("Engine identification");
    expect(await page.locator(".identification-result h4").evaluate((element) => getComputedStyle(element).marginBlockStart)).toBe("0px");
    const result = await rawResult();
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
    expect(result.checks).toHaveLength(117);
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

    const stored = await page.evaluate(() => localStorage.getItem("axolotl.results.v1"));
    expect(stored).toBeTruthy();
    expect(stored).not.toContain("axolotl_fixture=cookie-ok");
    expect(stored).not.toContain("frame_cookie=cookie-ok");

    const downloads = [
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
      if (filename.endsWith(".jsonl")) expect(content.trim().split("\n")).toHaveLength(117);
      if (filename.endsWith(".csv")) expect(content.startsWith("run_id,config_hash,check_id")).toBe(true);
      if (filename.endsWith(".md")) expect(content).toContain("# Axolotl results");
    }

    page.once("dialog", (dialog) => void dialog.accept());
    await page.click("#clear-results");
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])');
    expect(await page.evaluate(() => localStorage.getItem("axolotl.results.v1"))).toBeNull();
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
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])', { timeout: 120000 });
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
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])', { timeout: 120000 });
    const result = await rawResult();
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
    await page.waitForSelector('[data-view-panel="progress"]:not([hidden])');
    await page.click("#cancel-button");
    await page.waitForSelector('[data-view-panel="configure"]:not([hidden])');
    expect(await page.locator("#config-status").textContent()).toContain("Run cancelled");
    await page.waitForFunction(() => document.querySelectorAll(".axolotl-fixture-host").length === 0);
    expect(await page.evaluate(() => localStorage.getItem("axolotl.results.v1"))).toBeNull();
    expect(unexpectedErrors()).toEqual([]);
  });

  it("supports keyboard and mobile layouts with reduced motion", async () => {
    await page.setViewportSize({ width: 320, height: 720 });
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.scrollWidth,
      unlabeled: Array.from(document.querySelectorAll("input, select")).filter((element) => {
        const id = element.id;
        return !element.closest("label") && !(id && document.querySelector(`label[for="${id}"]`)) && !element.getAttribute("aria-label");
      }).length,
      unnamedButtons: Array.from(document.querySelectorAll("button, m3e-button")).filter((element) => {
        const style = getComputedStyle(element);
        return style.display !== "none" && !element.textContent?.trim() && !element.getAttribute("aria-label");
      }).length
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.unlabeled).toBe(0);
    expect(dimensions.unnamedButtons).toBe(0);
    expect(await page.locator("#review-button").isVisible()).toBe(true);
    expect(await page.locator("#preset-chips").isVisible()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => Boolean(customElements.get("m3e-theme") && customElements.get("m3e-button") && customElements.get("m3e-app-bar") && customElements.get("m3e-shape") && customElements.get("m3e-filter-chip-set") && customElements.get("m3e-icon")));
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("skip-link");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
    await page.locator('#preset-chips m3e-filter-chip[value="quick"]').focus();
    await page.keyboard.press("ArrowRight");
    await waitForPreset("full");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("value"))).toBe("full");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    const transitionDuration = await page.locator(".start-shape").evaluate((shape) => {
      const wrapper = shape.shadowRoot?.querySelector(".wrapper");
      return wrapper ? getComputedStyle(wrapper).transitionDuration : "";
    });
    expect(transitionDuration).toBe("0s");
    expect(unexpectedErrors()).toEqual([]);
  });
});