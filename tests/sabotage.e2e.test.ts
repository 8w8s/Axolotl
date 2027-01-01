// Each check must notice the breakage it is named after. A check that passes here is decoration.
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serveWebDirectory } from "../src/cli/serve.js";
import type { LocalWebServer } from "../src/cli/serve.js";

let server: LocalWebServer;
let browser: Browser;

beforeAll(async () => {
  server = await serveWebDirectory(fileURLToPath(new URL("../public/", import.meta.url)), 0);
  browser = await chromium.launch({ headless: true });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

const CASES: Array<[string, string, string, string]> = [
  ["a rewritten URL attribute read back", "urls.html", "fidelity-url-masking",
    "const g = Element.prototype.getAttribute; Element.prototype.getAttribute = function (n) { const v = g.call(this, n); return n === 'href' && v ? '/proxy/' + v : v; };"],
  ["rewritten function source", "rewrite.html", "fidelity-script-rewrite",
    "const t = Function.prototype.toString; Function.prototype.toString = function () { return t.call(this).replaceAll('.location', '.__location'); };"],
  ["a stripped integrity attribute", "integrity.html", "fidelity-integrity",
    "const g = Element.prototype.getAttribute; Element.prototype.getAttribute = function (n) { return n === 'integrity' ? null : g.call(this, n); };"],
  ["a broken blob worker", "blob.html", "fidelity-blob-data", "window.Worker = class { postMessage() {} terminate() {} };"],
  ["dropped localStorage writes", "forms.html", "fidelity-forms-storage", "Storage.prototype.setItem = function () {};"],
  ["dropped cookie writes", "forms.html", "fidelity-forms-storage",
    "const d = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie'); Object.defineProperty(Document.prototype, 'cookie', { get: d.get, set() {}, configurable: true });"],
  ["dropped frame storage", "frame.html", "iframe-storage", "Storage.prototype.setItem = function () {};"],
  ["rewritten message origin", "history.html", "fidelity-postmessage-history",
    "const d = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'origin'); Object.defineProperty(MessageEvent.prototype, 'origin', { get() { return this.data === 'axolotl-self' ? 'https://proxy.invalid' : d.get.call(this); } });"],
  ["broken streaming WebAssembly", "wasm.html", "fidelity-wasm", "WebAssembly.instantiateStreaming = () => Promise.reject(new Error('mime'));"],
  ["a service worker scope escape", "sw.html", "security-service-worker-scope",
    "const r = navigator.serviceWorker.register.bind(navigator.serviceWorker); navigator.serviceWorker.register = (u, o) => o?.scope === '../' ? Promise.resolve({ scope: location.origin + '/', unregister: async () => true }) : r(u, o);"]
];

async function outcome(fixture: string, id: string, sabotage?: string): Promise<unknown> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const url = `${server.url}/fixtures/${fixture}`;
    const read = async (): Promise<unknown> => {
      await page.waitForFunction((key) => Boolean((window as never as { __axolotlResults?: Record<string, unknown> }).__axolotlResults?.[key]), id);
      return page.evaluate((key) => (window as never as { __axolotlResults: Record<string, { pass?: boolean }> }).__axolotlResults[key]?.pass, id);
    };
    // A healthy visit first, so anything it leaves behind is there to fool the second one.
    await page.goto(url);
    expect(await read()).toBe(true);
    if (!sabotage) return true;
    await page.addInitScript(sabotage);
    await page.goto(url);
    return await read();
  } finally {
    await context.close();
  }
}

describe("sabotage", () => {
  it.each(CASES)("notices %s", async (_name, fixture, id, sabotage) => {
    expect(await outcome(fixture, id, sabotage)).toBe(false);
  }, 30000);
});
