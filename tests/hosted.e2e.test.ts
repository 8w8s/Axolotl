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
  await page.waitForFunction(() => {
    const choice = document.querySelector<HTMLElementTagNameMap["m3e-radio-group"]>("#preset");
    return Boolean(customElements.get("m3e-theme") && customElements.get("m3e-button") && customElements.get("m3e-app-bar") && customElements.get("m3e-radio-group") && customElements.get("m3e-radio") && choice?.value === "quick");
  });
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

async function waitForPreset(preset: HomePreset): Promise<void> {
  await page.waitForFunction((value) => {
    const choice = document.querySelector<HTMLElementTagNameMap["m3e-radio-group"]>("#preset");
    const selected = Array.from(document.querySelectorAll("m3e-radio")).filter((radio) => radio.hasAttribute("checked"));
    const label = value === "quick" ? "quick-local" : "full-local";
    return choice?.value === value && selected.length === 1 && selected[0]?.getAttribute("value") === value && document.querySelector("#run-label")?.textContent === label;
  }, preset);
}

async function choosePreset(preset: HomePreset): Promise<void> {
  await page.locator(`#preset m3e-radio[value="${preset}"]`).click();
  await waitForPreset(preset);
}

async function expectVisibleFocus(selector: string): Promise<void> {
  await page.locator(selector).focus();
  await page.waitForFunction((target) => {
    const element = document.querySelector(target);
    const ring = element?.shadowRoot?.querySelector("m3e-focus-ring");
    const outline = ring?.shadowRoot?.querySelector(".outline");
    return Boolean(element?.matches(":focus-visible") && outline?.classList.contains("visible"));
  }, selector);
  const focus = await page.locator(selector).evaluate((element) => {
    const outline = element.shadowRoot?.querySelector("m3e-focus-ring")?.shadowRoot?.querySelector(".outline");
    return {
      focusVisible: element.matches(":focus-visible"),
      ringVisible: outline?.classList.contains("visible") ?? false,
      outlineStyle: outline ? getComputedStyle(outline).outlineStyle : "",
      outlineWidth: outline ? getComputedStyle(outline).outlineWidth : "",
      animationDuration: outline ? getComputedStyle(outline).animationDuration : ""
    };
  });
  expect(focus.focusVisible).toBe(true);
  expect(focus.ringVisible).toBe(true);
  expect(focus.outlineStyle).toBe("solid");
  expect(Number.parseFloat(focus.outlineWidth)).toBeGreaterThanOrEqual(3);
  expect(focus.animationDuration).toBe("0s");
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
  it("loads a content-rich Home from a project subpath and requires review and consent", async () => {
    expect(page.url()).toContain("/Axolotl/");
    expect(await page.locator("h1").textContent()).toBe("Run a proxy benchmark");
    expect(await page.locator("h1").isVisible()).toBe(true);
    expect(await page.locator("#app-bar").evaluate((element) => element.tagName)).toBe("M3E-APP-BAR");
    expect(await page.locator("#app-bar [slot=\"title\"]").textContent()).toBe("Axolotl");
    expect(await page.locator("#app-bar [slot=\"leading\"]").count()).toBe(1);
    expect(await page.locator("#app-bar [slot=\"trailing\"] m3e-icon-button").count()).toBe(2);
    expect(await page.locator("#view-nav").isVisible()).toBe(true);
    expect(await page.locator("#view-nav [data-view]").evaluateAll((buttons) => buttons.map((button) => button.textContent?.trim()))).toEqual(["Home", "Results", "Privacy"]);
    expect(await page.locator("#review-button").evaluate((element) => element.tagName)).toBe("M3E-BUTTON");
    expect(await page.locator("#review-button").getAttribute("type")).toBe("submit");
    expect(await page.locator("#review-button").getAttribute("variant")).toBe("filled");
    expect(await page.locator("#review-button").textContent()).toBe("Review and run");
    expect(await page.locator("#preset").evaluate((element) => element.tagName)).toBe("M3E-RADIO-GROUP");
    expect(await page.locator("#preset m3e-radio").evaluateAll((radios) => radios.map((radio) => radio.getAttribute("value")))).toEqual(["quick", "full"]);
    expect(await page.locator("#preset .preset-copy strong").evaluateAll((labels) => labels.map((label) => label.textContent))).toEqual(["Short", "Full"]);
    expect(await page.locator("#preset m3e-radio[checked]").evaluateAll((radios) => radios.map((radio) => radio.getAttribute("value")))).toEqual(["quick"]);
    expect(await page.locator("#run-label").textContent()).toBe("quick-local");
    expect(await page.locator("#run-suite-count").textContent()).toBe("2 of 6");
    expect(await page.locator("#run-iterations").textContent()).toBe("1");
    expect(await page.locator("#run-timeout").textContent()).toBe("5000 ms");
    expect(await page.locator("[data-home-suite] > span:first-child").evaluateAll((labels) => labels.map((label) => label.textContent))).toEqual([
      "Fidelity and compatibility",
      "Redirects",
      "Iframes",
      "Security and containment",
      "Reliability",
      "Performance"
    ]);
    expect(await page.locator("[data-suite-state]").evaluateAll((states) => states.map((state) => state.textContent))).toEqual([
      "Included",
      "Full only",
      "Full only",
      "Full only",
      "Included",
      "Full only"
    ]);
    for (const selector of ["#advanced-settings", "#preset-autocomplete", ".context-label", ".intro", "footer", "m3e-fab", "m3e-autocomplete", "m3e-filter-chip-set", ".home-launcher", ".start-button"]) {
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

  it("uses a top-aligned asymmetric layout with visible focus", async () => {
    const layout = await page.evaluate(() => {
      const main = document.querySelector("main")?.getBoundingClientRect();
      const heading = document.querySelector("h1")?.getBoundingClientRect();
      const primary = document.querySelector(".home-primary")?.getBoundingClientRect();
      const details = document.querySelector(".run-details")?.getBoundingClientRect();
      const columns = getComputedStyle(document.querySelector(".home-layout") as Element).gridTemplateColumns;
      if (!main || !heading || !primary || !details) throw new Error("Home layout was incomplete");
      return {
        headingOffset: heading.top - main.top,
        primaryRight: primary.right,
        primaryWidth: primary.width,
        detailsLeft: details.left,
        detailsWidth: details.width,
        columnCount: columns.split(" ").filter(Boolean).length
      };
    });
    expect(layout.headingOffset).toBeGreaterThanOrEqual(0);
    expect(layout.headingOffset).toBeLessThan(80);
    expect(layout.columnCount).toBe(2);
    expect(layout.detailsLeft).toBeGreaterThanOrEqual(layout.primaryRight - 1);
    expect(layout.primaryWidth).toBeGreaterThan(layout.detailsWidth);
    await expectVisibleFocus('#preset m3e-radio[value="quick"]');
    await expectVisibleFocus("#review-button");
  });

  it("keeps exactly one preset selected when radios are clicked repeatedly", async () => {
    await choosePreset("full");
    expect(await page.locator("#preset").evaluate((choice: HTMLElementTagNameMap["m3e-radio-group"]) => choice.value)).toBe("full");
    expect(await page.locator("#run-label").textContent()).toBe("full-local");
    expect(await page.locator("#run-suite-count").textContent()).toBe("6 of 6");
    expect(await page.locator("#run-iterations").textContent()).toBe("3");
    expect(await page.locator("#run-timeout").textContent()).toBe("15000 ms");
    expect(await page.locator("[data-suite-state]").evaluateAll((states) => states.map((state) => state.textContent))).toEqual(Array(6).fill("Included"));
    await choosePreset("full");
    expect(await page.locator("#preset m3e-radio[checked]").count()).toBe(1);
    expect(await page.locator("#preset m3e-radio[checked]").getAttribute("value")).toBe("full");
    await choosePreset("quick");
    expect(await page.locator("#preset m3e-radio[checked]").count()).toBe(1);
    expect(await page.locator("#preset m3e-radio[checked]").getAttribute("value")).toBe("quick");
    expect(await page.locator("#run-label").textContent()).toBe("quick-local");
    expect(await page.locator("#run-suite-count").textContent()).toBe("2 of 6");
  });

  it("selects Short and Full by pointer and keyboard with the exact preset configuration", async () => {
    expect(await page.locator("#preset m3e-radio").evaluateAll((radios) => radios.map((radio) => radio.getAttribute("value")))).toEqual(["quick", "full"]);
    await reviewPreset("full");
    expect(await page.locator("#consent-run-summary").textContent()).toBe("full-local: 3 iterations, 6 suites, 15000 ms timeout. Bundled fixtures only.");
    await page.click("#back-configure");
    await choosePreset("quick");
    await page.locator('#preset m3e-radio[value="quick"]').focus();
    await page.keyboard.press("ArrowRight");
    await waitForPreset("full");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("value"))).toBe("full");
    await page.keyboard.press("Space");
    await waitForPreset("full");
    expect(await page.locator("#preset m3e-radio[checked]").count()).toBe(1);
    await page.keyboard.press("ArrowLeft");
    await waitForPreset("quick");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("value"))).toBe("quick");
    await page.keyboard.press("Space");
    await waitForPreset("quick");
    await page.locator("#review-button").focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-view-panel="consent"]:not([hidden])');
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

  it("cycles color and scheme and keeps the choice after reload", async () => {
    const theme = page.locator("#theme");
    await page.click("#seed-button");
    await page.click("#scheme-button");
    expect(await theme.getAttribute("color")).toBe("#7C5CFF");
    expect(await theme.getAttribute("scheme")).toBe("light");
    await page.reload();
    await waitForHome();
    expect(await theme.getAttribute("color")).toBe("#7C5CFF");
    expect(await theme.getAttribute("scheme")).toBe("light");
    expect(unexpectedErrors()).toEqual([]);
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
    const dimensions = await page.evaluate(() => {
      const primary = document.querySelector(".home-primary")?.getBoundingClientRect();
      const details = document.querySelector(".run-details")?.getBoundingClientRect();
      if (!primary || !details) throw new Error("Mobile Home layout was incomplete");
      const columns = getComputedStyle(document.querySelector(".home-layout") as Element).gridTemplateColumns;
      return {
        viewport: window.innerWidth,
        content: document.documentElement.scrollWidth,
        columnCount: columns.split(" ").filter(Boolean).length,
        primaryBottom: primary.bottom,
        detailsTop: details.top,
        unlabeled: Array.from(document.querySelectorAll("input, select, m3e-radio")).filter((element) => {
          const id = element.id;
          return !element.closest("label") && !(id && document.querySelector(`label[for="${id}"]`)) && !element.getAttribute("aria-label") && !element.getAttribute("aria-labelledby");
        }).length,
        unnamedButtons: Array.from(document.querySelectorAll("button, m3e-button")).filter((element) => {
          const style = getComputedStyle(element);
          return style.display !== "none" && !element.textContent?.trim() && !element.getAttribute("aria-label");
        }).length
      };
    });
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.columnCount).toBe(1);
    expect(dimensions.detailsTop).toBeGreaterThanOrEqual(dimensions.primaryBottom);
    expect(dimensions.unlabeled).toBe(0);
    expect(dimensions.unnamedButtons).toBe(0);
    expect(await page.locator("#review-button").isVisible()).toBe(true);
    expect(await page.locator("#preset").isVisible()).toBe(true);
    expect(await page.locator(".run-details").isVisible()).toBe(true);

    await page.reload({ waitUntil: "load" });
    await waitForHome();
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.className)).toBe("skip-link");
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");
    await page.locator('#preset m3e-radio[value="quick"]').focus();
    await page.keyboard.press("ArrowRight");
    await waitForPreset("full");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("value"))).toBe("full");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
    const motion = await page.locator('#preset m3e-radio[value="full"]').evaluate((radio) => {
      const outline = radio.shadowRoot?.querySelector("m3e-focus-ring")?.shadowRoot?.querySelector(".outline");
      if (!outline) throw new Error("Radio focus ring was missing");
      const style = getComputedStyle(outline);
      return {
        ringVisible: outline.classList.contains("visible"),
        animationName: style.animationName,
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth
      };
    });
    expect(motion).toEqual({ ringVisible: true, animationName: "none", outlineStyle: "solid", outlineWidth: "3px" });
    expect(unexpectedErrors()).toEqual([]);
  });
});
