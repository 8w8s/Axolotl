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
  await page.waitForFunction(() => Boolean(customElements.get("m3e-theme") && customElements.get("m3e-button") && customElements.get("m3e-fab") && customElements.get("m3e-autocomplete")));
});

afterEach(async () => {
  await context?.close();
});

type HomePreset = "quick" | "full";

async function waitForPreset(preset: HomePreset): Promise<void> {
  const label = preset === "quick" ? "Short" : "Full";
  await page.waitForFunction(({ value, text }) => {
    const input = document.querySelector<HTMLInputElement>("#preset");
    const choice = document.querySelector<HTMLElementTagNameMap["m3e-autocomplete"]>("#preset-autocomplete");
    return input?.value === text && choice?.value === value;
  }, { value: preset, text: label });
  await page.waitForFunction(() => document.querySelector("m3e-option-panel") === null);
}

async function choosePreset(preset: HomePreset): Promise<void> {
  await page.fill("#preset", "");
  await page.locator(`m3e-option-panel:popover-open m3e-option[value="${preset}"]`).click();
  await waitForPreset(preset);
  expect(await page.locator("#preset").inputValue()).toBe(preset === "quick" ? "Short" : "Full");
}

async function reviewPreset(preset: HomePreset, iterations?: number): Promise<void> {
  await choosePreset(preset);
  if (iterations !== undefined) {
    await page.click("#advanced-settings-summary");
    await page.fill("#iterations", String(iterations));
  }
  await page.click("#review-button");
  await page.waitForSelector('[data-view-panel="consent"]:not([hidden])');
}

async function startPreset(preset: HomePreset, iterations?: number): Promise<void> {
  await reviewPreset(preset, iterations);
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
  it("loads from a project subpath and requires review and consent", async () => {
    expect(page.url()).toContain("/Axolotl/");
    expect(await page.locator("h1").textContent()).toBe("Run the benchmark");
    expect(await page.locator(".view-nav m3e-button").count()).toBe(3);
    expect(await page.locator(".view-nav m3e-button").first().textContent()).toBe("Home");
    expect(await page.locator("#advanced-settings").getAttribute("open")).toBeNull();
    expect(await page.locator("#preset").isVisible()).toBe(true);
    expect(await page.locator("#preset").inputValue()).toBe("Short");
    expect(await page.locator("#preset-autocomplete m3e-option").evaluateAll((options) => options.map((option) => option.textContent?.trim()))).toEqual(["Short", "Full"]);
    expect(await page.locator("#review-button").evaluate((element) => element.tagName)).toBe("M3E-FAB");
    expect(await page.locator("#iterations").isVisible()).toBe(false);
    const resources = await page.evaluate(() => performance.getEntriesByType("resource").map((entry) => entry.name));
    expect(resources.some((resource) => resource.includes("/Axolotl/assets/"))).toBe(true);
    expect(await page.evaluate(() => document.fonts.check('16px "Google Sans Flex"'))).toBe(true);

    await reviewPreset("quick");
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

  it("keeps one Material outline around each field", async () => {
    await page.evaluate(() => customElements.whenDefined("m3e-form-field"));
    const fields = await page.locator("m3e-form-field").evaluateAll((elements) =>
      elements.map((field) => {
        const controls = field.querySelectorAll("input, select, textarea");
        const control = controls[0];
        const style = control ? getComputedStyle(control) : null;
        const outline = field.shadowRoot?.querySelector(".outline-start");
        return {
          controlCount: controls.length,
          shadowControlCount: field.shadowRoot?.querySelectorAll("input, select, textarea").length ?? -1,
          borderWidth: style?.borderTopWidth ?? "",
          background: style?.backgroundColor ?? "",
          padding: style?.padding ?? "",
          outlineWidth: outline ? getComputedStyle(outline).borderTopWidth : ""
        };
      })
    );
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      expect(field.controlCount).toBe(1);
      expect(field.shadowControlCount).toBe(0);
      expect(field.borderWidth).toBe("0px");
      expect(field.background).toBe("rgba(0, 0, 0, 0)");
      expect(field.padding).toBe("0px");
      expect(field.outlineWidth).toBe("1px");
    }
    await page.locator("#preset").focus();
    const focus = await page.locator("#preset").evaluate((control) => {
      const outline = control.closest("m3e-form-field")?.shadowRoot?.querySelector(".outline-start");
      return {
        focusVisible: control.matches(":focus-visible"),
        controlOutline: getComputedStyle(control).outlineStyle,
        fieldOutlineWidth: outline ? getComputedStyle(outline).borderTopWidth : ""
      };
    });
    expect(focus.focusVisible).toBe(true);
    expect(focus.controlOutline).toBe("none");
    expect(focus.fieldOutlineWidth).toBe("2px");
    expect(await page.locator("#review-button").getAttribute("size")).toBe("large");
    expect(await page.locator("#review-button .start-icon").count()).toBe(1);
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Short test");
  });

  it("keeps preset guidance visible", async () => {
    const readHint = () => page.locator("#preset-hint").evaluate((hint) => {
      const subscript = hint.closest("m3e-form-field")?.shadowRoot?.querySelector(".subscript");
      return {
        text: hint.textContent?.trim(),
        opacity: subscript ? getComputedStyle(subscript).opacity : ""
      };
    });
    const shortHint = { text: "One pass over fidelity and reliability fixtures.", opacity: "1" };
    expect(await readHint()).toEqual(shortHint);
    await choosePreset("full");
    expect(await readHint()).toEqual({ text: "Three rotated passes over all six suites.", opacity: "1" });
    await choosePreset("quick");
    expect(await readHint()).toEqual(shortHint);
  });

  it("selects Short and Full with autocomplete and rejects other values", async () => {
    await choosePreset("full");
    expect(await page.locator("#run-label").inputValue()).toBe("full-local");
    expect(await page.locator("#iterations").inputValue()).toBe("3");
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Full test");

    await page.fill("#preset", "Long");
    await page.locator("#preset").press("Tab");
    await waitForPreset("full");
    expect(await page.locator("#preset").inputValue()).toBe("Full");
    expect(await page.locator('[data-view-panel="consent"]').isVisible()).toBe(false);

    await page.fill("#preset", "Short");
    await page.locator("#preset").press("Enter");
    await waitForPreset("quick");
    expect(await page.locator("#run-label").inputValue()).toBe("quick-local");
    expect(await page.locator("#iterations").inputValue()).toBe("1");
    expect(await page.locator("#review-button").getAttribute("aria-label")).toBe("Review and run Short test");
  });

  it("runs every hosted registry entry and exports four redacted formats", async () => {
    await startPreset("full", 1);
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])', { timeout: 120000 });
    expect(await page.locator(".category-result").count()).toBe(6);
    expect(await page.locator(".category-result .result-details").first().getAttribute("open")).toBeNull();
    expect(await page.locator(".identification-results").getAttribute("open")).toBeNull();
    expect(await page.locator(".issue-list").getAttribute("open")).toBeNull();
    expect(await page.locator("#results-content").textContent()).toContain("Engine identification");
    expect(await page.locator(".identification-result h4").evaluate((element) => getComputedStyle(element).marginBlockStart)).toBe("0px");
    const result = await rawResult();
    expect(result.mode).toBe("hosted");
    expect(result.composite).toBeNull();
    expect(result.config.targets).toEqual([]);
    expect(result.config.externalTargets).toBe(false);
    expect(result.metadata.isolatedWorld).toBe(false);
    expect(result.metadata.contextIsolation).toBe("iframe");
    expect(result.metadata.proxyHooksMayAffectHarness).toBe(true);
    expect(result.metadata.identifications.current?.engine).toBe("unknown");
    expect(result.checks).toHaveLength(39);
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
      if (filename.endsWith(".jsonl")) expect(content.trim().split("\n")).toHaveLength(39);
      if (filename.endsWith(".csv")) expect(content.startsWith("run_id,config_hash,check_id")).toBe(true);
      if (filename.endsWith(".md")) expect(content).toContain("# Axolotl results");
    }

    page.once("dialog", (dialog) => void dialog.accept());
    await page.click("#clear-results");
    await page.waitForSelector('[data-view-panel="results"]:not([hidden])');
    expect(await page.evaluate(() => localStorage.getItem("axolotl.results.v1"))).toBeNull();
    expect(await page.locator("#results-content").textContent()).toContain("No completed run");
    expect(unexpectedErrors()).toEqual([]);
  }, 180000);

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

  it("validates configuration and supports keyboard and mobile layouts", async () => {
    await page.click("#advanced-settings-summary");
    for (const checkbox of await page.locator('input[name="suites"]').all()) await checkbox.uncheck();
    await page.click("#review-button");
    await page.waitForFunction(() => document.querySelector("#config-error")?.textContent?.includes("suites must be a non-empty array"));
    expect(await page.locator("#config-error").textContent()).toContain("suites must be a non-empty array");
    await page.check('input[name="suites"][value="fidelity"]');
    await page.fill("#iterations", "0");
    await page.click("#review-button");
    await page.waitForFunction(() => document.querySelector("#config-error")?.textContent?.includes("iterations must be an integer from 1 to 20"));
    expect(await page.locator("#config-error").textContent()).toContain("iterations must be an integer from 1 to 20");

    await page.setViewportSize({ width: 320, height: 720 });
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      content: document.documentElement.scrollWidth,
      unlabeled: Array.from(document.querySelectorAll("input, select")).filter((element) => {
        const id = element.id;
        return !element.closest("label") && !(id && document.querySelector(`label[for="${id}"]`)) && !element.getAttribute("aria-label");
      }).length,
      unnamedButtons: Array.from(document.querySelectorAll("m3e-button, m3e-fab")).filter((element) => {
        const style = getComputedStyle(element);
        return style.display !== "none" && !element.textContent?.trim() && !element.getAttribute("aria-label");
      }).length
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.unlabeled).toBe(0);
    expect(dimensions.unnamedButtons).toBe(0);

    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => Boolean(customElements.get("m3e-theme") && customElements.get("m3e-button") && customElements.get("m3e-fab") && customElements.get("m3e-autocomplete")));
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("skip-link");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
    await page.locator("#preset").focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Full");
    await page.keyboard.press("Enter");
    expect(await page.locator("#preset").inputValue()).toBe("Full");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    expect(unexpectedErrors()).toEqual([]);
  });
});
