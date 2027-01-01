// A Full hosted run in a real engine. Nothing sits between the browser and the app, so any failure is ours.
import * as playwright from "playwright";
import { serveWebDirectory } from "../dist/cli/serve.js";

const name = process.argv[2] ?? "firefox";
const server = await serveWebDirectory("dist/web", 0);
const browser = await playwright[name].launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
await page.goto(server.url);
await page.click('#preset m3e-filter-chip[value="full"]');
await page.click("#start-shape");
await page.click("#consent-button");
await page.waitForSelector('#home[data-state="done"]', { timeout: 420000 });
const checks = await page.evaluate(() => {
  for (const key of Object.keys(localStorage)) {
    const value = JSON.parse(localStorage.getItem(key));
    if (value?.checks ?? value?.result?.checks) return value.checks ?? value.result.checks;
  }
  return [];
});
const bad = checks.filter((check) => !["pass", "unknown"].includes(check.status));
for (const check of bad) console.log(check.id, check.status, JSON.stringify(check.actual ?? check.reason));
console.log(name, checks.filter((check) => check.status === "pass").length, "pass of", checks.length, errors);
await browser.close();
await server.close();
// The classification fixture reports "challenge" by design.
process.exit(checks.length && bad.every((check) => check.status === "challenge") ? 0 : 1);
