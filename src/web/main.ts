import "@m3e/web/theme";
import "@m3e/web/button";
import "@m3e/web/card";
import "@m3e/web/chips";
import "@m3e/web/dialog";
import "@m3e/web/expansion-panel";
import "@m3e/web/nav-bar";
import "@m3e/web/nav-rail";
import "@m3e/web/shape";
import "./styles.css";
import { ConfigError, DEFAULT_CONFIG, parseConfig } from "../core/config.js";
import { createReports } from "../core/reports.js";
import type { ReportFiles } from "../core/reports.js";
import { definitionById, suiteLabels } from "../core/registry.js";
import { RunnerCancelledError, runBenchmark } from "../core/runner.js";
import { securityGate } from "../core/scoring.js";
import { SUITES } from "../core/types.js";
import type {
  AxolotlConfig,
  BenchmarkResult,
  RunnerEvent,
  SuiteId
} from "../core/types.js";
import { HostedRuntime } from "./runtime.js";
import { clearStoredResult, loadStoredResult, saveStoredResult } from "./storage.js";
import { addScore, clearScores, describeBrowser, loadScores, buildSummary, coverage, failedCount, overallScore, verdict } from "./summary.js";

type ViewName = "home" | "results" | "leaderboard";
type HomeState = "idle" | "consent" | "running" | "done";
type PresetName = "quick" | "full";

interface Preset {
  label: string;
  suites: SuiteId[];
  iterations: number;
  timeoutMs: number;
}

const PRESETS: Record<PresetName, Preset> = {
  quick: {
    label: "quick-local",
    suites: ["fidelity", "reliability"],
    iterations: 1,
    timeoutMs: 5000
  },
  full: {
    label: "full-local",
    suites: [...SUITES],
    iterations: 3,
    timeoutMs: 15000
  }
};

const COMMIT = String(import.meta.env.VITE_AXOLOTL_REPOSITORY_COMMIT ?? "unknown");
const SUITE_SHAPES = ["soft-burst", "flower", "4-sided-cookie", "gem", "sunny", "puffy"] as const;

const IDLE_SHAPES = ["12-sided-cookie", "sunny", "9-sided-cookie", "8-leaf-clover", "soft-burst"] as const;

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing interface element: ${id}`);
  return element;
}

function presetGroup(): HTMLElementTagNameMap["m3e-filter-chip-set"] {
  return byId("preset") as HTMLElementTagNameMap["m3e-filter-chip-set"];
}

function node(tag: string, className = "", text = ""): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function setShape(name: string): void {
  byId("shape").setAttribute("name", name);
}

function showMessage(id: string, message: string): void {
  byId(id).textContent = message;
}

let currentView: ViewName = "home";
let homeState: HomeState = "idle";
let pendingConfig: AxolotlConfig | null = null;
let activeController: AbortController | null = null;
let currentResult: BenchmarkResult | null = loadStoredResult();
let storageWarning = "";
let lastPreset: PresetName = "quick";

function updateNav(): void {
  const locked = homeState === "consent" || homeState === "running";
  for (const item of document.querySelectorAll<HTMLElement>("[data-view]")) {
    const selected = item.dataset.view === currentView;
    if (selected) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
    item.toggleAttribute("selected", selected);
    item.toggleAttribute("disabled", locked);
  }
}

function showView(view: ViewName): void {
  currentView = view;
  scrollTo(0, 0);
  for (const panel of document.querySelectorAll<HTMLElement>("[data-view-panel]")) {
    panel.hidden = panel.dataset.viewPanel !== view;
  }
  updateNav();
}

// The idle shape keeps morphing so Home does not sit still.
let idleStep = 0;
setInterval(() => {
  if (homeState !== "idle" || currentView !== "home" || document.hidden) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  idleStep += 1;
  setShape(IDLE_SHAPES[idleStep % IDLE_SHAPES.length]!);
}, 2600);

function setHome(state: HomeState): void {
  homeState = state;
  byId("home").dataset.state = state;
  byId("home").classList.remove("measuring");
  if (state === "idle") setShape("12-sided-cookie");
  if (state === "consent") setShape("4-sided-cookie");
  if (state === "done") setShape("9-sided-cookie");
  updateNav();
}

function readConfig(): AxolotlConfig {
  const preset = PRESETS[lastPreset];
  const config = parseConfig({
    ...DEFAULT_CONFIG,
    label: preset.label,
    targets: [],
    suites: [...preset.suites],
    iterations: preset.iterations,
    timeoutMs: preset.timeoutMs,
    maxRedirects: 10,
    concurrency: 1,
    output: "./axolotl-results",
    externalTargets: false,
    externalConsent: false,
    viewport: { ...DEFAULT_CONFIG.viewport },
    seed: DEFAULT_CONFIG.seed
  });
  if (config.targets.length > 0 || config.externalTargets || config.externalConsent) {
    throw new ConfigError("Hosted mode supports bundled fixtures only");
  }
  return config;
}

function statusBadge(value: string, text = value): HTMLElement {
  const badge = node("span", "status-badge", text);
  badge.dataset.status = value;
  return badge;
}

function panel(title: string, className = ""): HTMLElement {
  const element = node("m3e-expansion-panel", className);
  const header = node("span", "row");
  header.slot = "header";
  header.appendChild(node("span", "", title));
  element.appendChild(header);
  return element;
}

function formatNumber(value: number | "unknown" | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "unknown";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function appendMetric(list: HTMLElement, label: string, value: string): void {
  const wrapper = node("div");
  wrapper.append(node("dt", "", label), node("dd", "", value));
  list.appendChild(wrapper);
}

function renderResults(): void {
  const container = byId("results-content");
  container.replaceChildren();
  byId("export-actions").hidden = currentResult === null;
  if (!currentResult) {
    container.appendChild(node("p", "muted", "No completed run yet. Start one from Home."));
    return;
  }
  const result = currentResult;
  const summary = node("section", "result-summary");
  summary.appendChild(node("h3", "", result.label === "full-local" ? "Full run" : "Short run"));
  summary.appendChild(node("p", "", `Finished ${new Date(result.finishedAt).toLocaleString()}.`));
  const security = result.categories.filter((category) => category.suite === "security" && category.total > 0);
  const gate = security.length > 0 ? securityGate(result.categories) : "not-applicable";
  if (gate !== "not-applicable") {
    const gateLine = node("p", `gate-line gate-${gate}`);
    gateLine.append(node("strong", "", `Security gate: ${gate}`), document.createTextNode(" Security failures cannot be offset by speed."));
    summary.appendChild(gateLine);
  }
  if (storageWarning) summary.appendChild(node("p", "form-error", storageWarning));
  summary.appendChild(node("p", "muted", "The score on Home is the average of the suite scores. Unknown results are excluded." + (result.checks.some((check) => check.iteration > 1) ? " Counts include every iteration." : "")));
  container.appendChild(summary);

  const identifications = Object.entries(result.metadata.identifications ?? {});
  if (identifications.length > 0) {
    const identificationSection = panel("Engine identification");
    identificationSection.appendChild(node(
      "p",
      "",
      "Inferred from observable behavior. Optional labels are not used. Unknown means the evidence was weak or ambiguous."
    ));
    for (const [targetId, identification] of identifications) {
      const targetLabel = targetId === "current" ? "This browser" : result.targets.find((target) => target.id === targetId)?.label ?? targetId;
      const section = node("section", "identification-result");
      const heading = node("div", "category-heading");
      heading.append(node("h4", "", targetLabel), statusBadge(identification.engine));
      section.appendChild(heading);
      section.appendChild(node(
        "p",
        "",
        identification.engine === "unknown" ? identification.reason : `Confidence: ${Math.round(identification.confidence * 100)}/100. ${identification.reason}`
      ));
      if (identification.candidates.length > 0) {
        const details = panel("Supporting signals");
        const list = node("ul", "capability-list");
        for (const candidate of identification.candidates) {
          const item = node("li");
          item.appendChild(node("strong", "", `${candidate.engine}: ${candidate.score}/100`));
          const signals = candidate.signals
            .map((signal) => `${signal.channel}: ${signal.name}`)
            .join("; ");
          item.appendChild(node("p", "", signals || "No supporting signals"));
          list.appendChild(item);
        }
        details.appendChild(list);
        section.appendChild(details);
      }
      identificationSection.appendChild(section);
    }
    container.appendChild(identificationSection);
  }

  const categories = node("div", "category-results");
  for (const category of result.categories) {
    if (category.total === 0) continue;
    const section = node("m3e-card", "category-result");
    section.setAttribute("variant", "filled");
    const body = node("div");
    body.slot = "content";
    const heading = node("div", "category-heading");
    heading.append(node("h3", "", suiteLabels()[category.suite]), statusBadge(category.gate, category.gate === "unknown" ? "incomplete" : category.gate));
    body.appendChild(heading);
    const metrics = node("dl", "score-grid score-grid-primary");
    const covered = coverage(result.checks.filter((check) => check.suite === category.suite));
    appendMetric(metrics, "Score", category.score === null ? "unknown" : covered.partial ? "partial" : `${formatNumber(category.score)}/100`);
    appendMetric(metrics, "Pass", String(category.passed));
    appendMetric(metrics, "Fail", String(category.failed));
    appendMetric(metrics, "Not measured", String(category.unknown));
    body.appendChild(metrics);
    const details = panel("More detail");
    const extraMetrics = node("dl", "score-grid");
    appendMetric(extraMetrics, "Partial", String(category.partial));
    appendMetric(extraMetrics, "Excluded", String(category.excluded));
    appendMetric(extraMetrics, "Median ms", formatNumber(category.timing?.medianMs));
    appendMetric(extraMetrics, "Range ms", `${formatNumber(category.timing?.minMs)} to ${formatNumber(category.timing?.maxMs)}`);
    appendMetric(extraMetrics, "Samples", String(category.timing?.sampleCount ?? 0));
    details.appendChild(extraMetrics);
    body.appendChild(details);
    section.appendChild(body);
    categories.appendChild(section);
  }
  container.appendChild(categories);

  const issues = result.checks.filter((check) => check.status !== "pass");
  // Iterations repeat the same reason many times, so group by outcome and name the checks once.
  const groups = new Map<string, { status: string; reason: string; titles: Set<string> }>();
  for (const check of issues) {
    const reason = check.reason ?? "No reason was supplied. Inspect the raw result for actual values.";
    const key = `${check.status}|${reason}`;
    const group = groups.get(key) ?? { status: check.status, reason, titles: new Set<string>() };
    group.titles.add(check.title);
    groups.set(key, group);
  }
  const issueSection = panel(`Issues (${new Set(issues.map((check) => check.id)).size})`);
  if (issues.length === 0) {
    issueSection.appendChild(node("p", "", "No failed, challenged, partial, or unknown checks."));
  } else {
    const list = node("ul");
    for (const group of groups.values()) {
      const item = node("li");
      const line = node("div", "issue-heading");
      line.append(node("strong", "", group.reason), statusBadge(group.status));
      item.appendChild(line);
      item.appendChild(node("p", "muted", [...group.titles].join(", ")));
      list.appendChild(item);
    }
    issueSection.appendChild(list);
  }
  container.appendChild(issueSection);
}

function renderScore(result: BenchmarkResult): void {
  const score = overallScore(result);
  byId("score").replaceChildren(node("strong", "", score === null ? "?" : String(score)), node("span", "", "out of 100"));
  const summary = byId("summary");
  const all = coverage(result.checks);
  summary.replaceChildren(node("p", "muted coverage", `Based on ${all.measured} of ${all.total} checks`), node("p", "verdict", verdict(describeBrowser(navigator), result.metadata.identifications?.current, failedCount(result.checks))));
  if (storageWarning) summary.appendChild(node("p", "", storageWarning));
  for (const category of result.categories) {
    if (category.total === 0) continue;
    const section = panel(suiteLabels()[category.suite]);
    const covered = coverage(result.checks.filter((check) => check.suite === category.suite));
    section.querySelector('[slot="header"]')?.appendChild(node("strong", "", category.score === null ? "?" : covered.partial ? "partial" : String(Math.round(category.score))));
    const list = node("ul", "checks");
    // One row per check: the worst iteration wins, so a flaky pass is not hidden.
    const rows = new Map<string, { title: string; status: string }>();
    for (const check of result.checks.filter((entry) => entry.suite === category.suite)) {
      if (!rows.has(check.id) || check.status !== "pass") rows.set(check.id, check);
    }
    for (const check of rows.values()) {
      const row = node("li", "row");
      row.append(node("span", "", check.title), statusBadge(check.status));
      list.appendChild(row);
    }
    if (covered.measured < covered.total) {
      section.querySelector('[slot="header"] > span')?.appendChild(node("small", "muted", `${covered.measured} of ${covered.total} measured`));
    }
    section.appendChild(list);
    summary.appendChild(section);
  }
  const actions = node("div", "actions");
  const report = node("m3e-button", "", "Download report");
  report.id = "download-report";
  report.setAttribute("variant", "filled");
  report.addEventListener("click", downloadSummary);
  const again = node("m3e-button", "", "Run again");
  again.setAttribute("variant", "tonal");
  again.addEventListener("click", () => setHome("idle"));
  actions.append(report, again);
  summary.appendChild(actions);
}

function renderLeaderboard(): void {
  const container = byId("leaderboard-content");
  container.replaceChildren();
  const scores = loadScores();
  if (scores.length === 0) {
    container.appendChild(node("p", "muted", "No scores yet. Finish a run to get on the board."));
    return;
  }
  // Short and Full cover different suites, so they rank separately.
  for (const [preset, title] of [["quick", "Short"], ["full", "Full"]] as const) {
    const entries = scores.filter((entry) => entry.preset === preset);
    if (entries.length === 0) continue;
    container.appendChild(node("h3", "", title));
    entries.forEach((entry, index) => {
      const card = node("m3e-card", "leader");
      card.setAttribute("variant", "filled");
      const row = node("div", "row");
      row.slot = "content";
      const who = node("div");
      who.className = "who";
      who.append(node("div", "", entry.browser), node("div", "muted", new Date(entry.at).toLocaleDateString(undefined, { dateStyle: "medium" })));
      const rank = node("div", "rank");
      const badge = node("m3e-shape");
      badge.setAttribute("name", index === 0 ? "sunny" : "9-sided-cookie");
      rank.append(badge, node("span", "", String(index + 1)));
      row.append(rank, who, node("strong", "", String(entry.score)));
      card.appendChild(row);
      container.appendChild(card);
    });
  }
}

function askConsent(): void {
  if (homeState !== "idle") return;
  try {
    pendingConfig = readConfig();
  } catch (error) {
    showMessage("home-message", errorText(error));
    return;
  }
  showMessage("home-message", "");
  byId("consent-run").textContent = lastPreset === "quick" ? "Short" : "Full";
  setHome("consent");
  // Let the shape finish morphing before the popup covers it.
  const delay = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 500;
  setTimeout(() => void dialog().show(), delay);
}

function dialog(): HTMLElementTagNameMap["m3e-dialog"] {
  return byId("consent-dialog") as HTMLElementTagNameMap["m3e-dialog"];
}

function progressEvent(event: RunnerEvent, config: AxolotlConfig, progress: { total: number; completed: number }): void {
  if (event.type === "planned") {
    progress.total = event.checkIds.length * config.iterations;
  } else if (event.type === "check-start") {
    const suite = definitionById(event.checkId).suite;
    // Keep host animation out of timing checks.
    byId("home").classList.toggle("measuring", suite === "performance");
    setShape(SUITE_SHAPES[SUITES.indexOf(suite)] ?? "soft-burst");
    showMessage("current-check", suiteLabels()[suite]);
  } else if (event.type === "check-end") {
    progress.completed += 1;
    showMessage("run-percent", `${Math.round(progress.completed / Math.max(1, progress.total) * 100)}%`);
  }
}

async function startRun(config: AxolotlConfig): Promise<void> {
  if (homeState === "running") return;
  storageWarning = "";
  const preset = lastPreset;
  const controller = new AbortController();
  activeController = controller;
  const runtime = new HostedRuntime(config, document.baseURI, COMMIT);
  const progress = { total: 0, completed: 0 };
  showMessage("run-percent", "0%");
  showMessage("current-check", "Preparing");
  byId("cancel-button").removeAttribute("disabled");
  setHome("running");
  setShape("soft-burst");
  byId("cancel-button").focus();
  try {
    const result = await runBenchmark(config, runtime, {
      signal: controller.signal,
      repositoryCommit: COMMIT,
      onEvent: (event) => progressEvent(event, config, progress)
    });
    currentResult = result;
    try {
      saveStoredResult(result);
      const score = overallScore(result);
      if (score !== null) {
        const { browser, os } = describeBrowser(navigator);
        addScore({ score, preset, browser: `${browser} on ${os}`, at: result.finishedAt });
      }
    } catch (error) {
      storageWarning = `Browser storage failed: ${errorText(error)}. Export the result before leaving.`;
    }
    renderResults();
    renderScore(result);
    setHome("done");
    byId("score").focus({ preventScroll: true });
  } catch (error) {
    showMessage("home-message", error instanceof RunnerCancelledError || controller.signal.aborted
      ? "Run cancelled. Nothing was saved."
      : `Run could not complete: ${errorText(error)}`);
    setHome("idle");
  } finally {
    await runtime.close();
    activeController = null;
  }
}

function downloadReport(key: keyof ReportFiles, filename: string, type: string): void {
  if (!currentResult) {
    showMessage("export-status", "No completed result is available to export.");
    return;
  }
  saveFile(createReports(currentResult)[key], filename, type);
}

function downloadSummary(): void {
  if (!currentResult) return;
  const content = JSON.stringify(buildSummary(currentResult, navigator), null, 2) + "\n";
  saveFile(content, "axolotl-summary.json", "application/json;charset=utf-8");
}

function saveFile(content: string, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showMessage("export-status", `${filename} was created locally. No upload occurred.`);
}

function clearResults(): void {
  if (!currentResult) return;
  void clearDialog().hide();
  try {
    clearStoredResult();
    clearScores();
    currentResult = null;
    storageWarning = "";
    renderResults();
    if (homeState === "done") setHome("idle");
  } catch (error) {
    showMessage("export-status", `Could not clear browser storage: ${errorText(error)}`);
  }
}

byId("start-shape").addEventListener("click", askConsent);
byId("decline-button").addEventListener("click", () => dialog().hide());
byId("consent-button").addEventListener("click", () => {
  if (homeState !== "consent" || !pendingConfig) return;
  void startRun(pendingConfig);
  dialog().hide();
});
dialog().addEventListener("closed", () => {
  if (homeState === "consent") setHome("idle");
});

presetGroup().addEventListener("change", () => {
  const value = presetGroup().value;
  if (value === "quick" || value === "full") {
    lastPreset = value;
    return;
  }
  // Filter chips can be toggled off; a run always needs a variant.
  const chip = presetGroup().querySelector<HTMLElementTagNameMap["m3e-filter-chip"]>(`[value="${lastPreset}"]`);
  if (chip) chip.selected = true;
});

byId("cancel-button").addEventListener("click", () => {
  if (!activeController) return;
  byId("cancel-button").setAttribute("disabled", "");
  activeController.abort();
});
const clearDialog = (): HTMLElementTagNameMap["m3e-dialog"] => byId("clear-dialog") as HTMLElementTagNameMap["m3e-dialog"];
byId("clear-results").addEventListener("click", () => void clearDialog().show());
byId("clear-cancel").addEventListener("click", () => void clearDialog().hide());
byId("clear-confirm").addEventListener("click", clearResults);
byId("download-summary").addEventListener("click", downloadSummary);

const downloads: Array<{ id: string; key: keyof ReportFiles; filename: string; type: string }> = [
  { id: "download-json", key: "results.json", filename: "axolotl-results.json", type: "application/json;charset=utf-8" },
  { id: "download-jsonl", key: "runs.jsonl", filename: "axolotl-runs.jsonl", type: "application/x-ndjson;charset=utf-8" },
  { id: "download-csv", key: "results.csv", filename: "axolotl-results.csv", type: "text/csv;charset=utf-8" },
  { id: "download-markdown", key: "results.md", filename: "axolotl-results.md", type: "text/markdown;charset=utf-8" }
];
for (const download of downloads) {
  byId(download.id).addEventListener("click", () => downloadReport(download.key, download.filename, download.type));
}

for (const item of document.querySelectorAll<HTMLElement>("[data-view]")) {
  item.addEventListener("click", () => {
    if (homeState === "consent" || homeState === "running") return;
    const view = item.dataset.view as ViewName;
    if (view === "results") renderResults();
    if (view === "leaderboard") renderLeaderboard();
    showView(view);
  });
}

// Phones get a bottom bar, wider windows the side rail: same items, moved between the two.
const compact = matchMedia("(max-width: 599px)");
const navItems = [...document.querySelectorAll("#view-nav [data-view]")];
const placeNav = (): void => byId(compact.matches ? "view-bar" : "view-nav").append(...navItems);
compact.addEventListener("change", placeNav);
placeNav();

renderResults();
