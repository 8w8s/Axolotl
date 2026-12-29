import "@m3e/web/theme";
import "@m3e/web/app-bar";
import "@m3e/web/button";
import "@m3e/web/chips";
import "@m3e/web/progress-indicator";
import "@m3e/web/card";
import "@m3e/web/checkbox";
import "@m3e/web/expansion-panel";
import "@m3e/web/icon-button";
import "@m3e/web/loading-indicator";
import "@m3e/web/nav-bar";
import "@m3e/web/shape";
import { initLook } from "./look.js";
import "./styles.css";
import { ConfigError, DEFAULT_CONFIG, parseConfig } from "../core/config.js";
import { createReports } from "../core/reports.js";
import type { ReportFiles } from "../core/reports.js";
import { CHECK_DEFINITIONS, suiteLabels } from "../core/registry.js";
import { RunnerCancelledError, runBenchmark } from "../core/runner.js";
import { securityGate } from "../core/scoring.js";
import { SUITES } from "../core/types.js";
import type {
  AxolotlConfig,
  BenchmarkResult,
  CapabilityLevel,
  CheckDefinition,
  RunnerEvent,
  SuiteId
} from "../core/types.js";
import { HostedRuntime } from "./runtime.js";
import { clearStoredResult, loadStoredResult, saveStoredResult } from "./storage.js";

type ViewName = "configure" | "consent" | "progress" | "results" | "raw" | "privacy";
type PresetName = "quick" | "full";

interface Preset {
  label: string;
  suites: SuiteId[];
  iterations: number;
  timeoutMs: number;
  summary: string;
  shape: "12-sided-cookie" | "soft-burst";
}

const PRESETS: Record<PresetName, Preset> = {
  quick: {
    label: "quick-local",
    suites: ["fidelity", "reliability"],
    iterations: 1,
    timeoutMs: 5000,
    summary: "2 suites, 1 iteration",
    shape: "12-sided-cookie"
  },
  full: {
    label: "full-local",
    suites: [...SUITES],
    iterations: 3,
    timeoutMs: 15000,
    summary: "6 suites, 3 iterations",
    shape: "soft-burst"
  }
};

const COMMIT = String(import.meta.env.VITE_AXOLOTL_REPOSITORY_COMMIT ?? "unknown");
const VIEW_NAMES = new Set<ViewName>(["configure", "consent", "progress", "results", "raw", "privacy"]);

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing interface element: ${id}`);
  return element;
}

function consentBox(): HTMLElementTagNameMap["m3e-checkbox"] {
  return byId("consent") as HTMLElementTagNameMap["m3e-checkbox"];
}

function presetGroup(id: string): HTMLElementTagNameMap["m3e-filter-chip-set"] {
  const element = byId(id);
  if (element.tagName !== "M3E-FILTER-CHIP-SET") throw new Error("Not a chip set: " + id);
  return element as HTMLElementTagNameMap["m3e-filter-chip-set"];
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

function setDisabled(id: string, disabled: boolean): void {
  byId(id).toggleAttribute("disabled", disabled);
}

function setVisible(id: string, visible: boolean): void {
  byId(id).hidden = !visible;
}

function showMessage(id: string, message: string): void {
  const element = byId(id);
  element.textContent = message;
  element.hidden = !message;
}

function clearMessages(): void {
  showMessage("config-error", "");
  showMessage("config-status", "");
  showMessage("consent-error", "");
}

let currentView: ViewName = "configure";
let running = false;
let pendingConfig: AxolotlConfig | null = null;
let activeController: AbortController | null = null;
let currentResult: BenchmarkResult | null = loadStoredResult();
let storageWarning = "";

function updateNav(): void {
  const buttons = document.querySelectorAll<HTMLElement>("[data-view]");
  for (const button of buttons) {
    const target = button.dataset.view;
    const selected = target === currentView || (currentView === "consent" && target === "configure");
    if (selected) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
    button.toggleAttribute("selected", selected);
    button.toggleAttribute("disabled", running);
  }
}

function showView(view: ViewName, focus = true): void {
  currentView = view;
  for (const panel of document.querySelectorAll<HTMLElement>("[data-view-panel]")) {
    panel.hidden = panel.dataset.viewPanel !== view;
  }
  byId("main").classList.toggle("home-main", view === "configure");
  updateNav();
  if (focus) byId("main").focus({ preventScroll: true });
}

function applyPreset(name: PresetName): void {
  const preset = PRESETS[name];
  byId("preset-summary").textContent = preset.summary;
  byId("orb-shape").setAttribute("name", preset.shape);
  byId("run-label").textContent = preset.label;
  byId("run-suite-count").textContent = `${preset.suites.length} of ${SUITES.length}`;
  byId("run-iterations").textContent = String(preset.iterations);
  byId("run-timeout").textContent = `${preset.timeoutMs} ms`;
  for (const item of document.querySelectorAll<HTMLElement>("[data-home-suite]")) {
    const included = preset.suites.includes(item.dataset.homeSuite as SuiteId);
    item.toggleAttribute("data-included", included);
    const state = item.querySelector<HTMLElement>("[data-suite-state]");
    if (state) state.textContent = included ? "Included" : "Full only";
  }
  clearMessages();
}

function selectedPreset(): PresetName {
  const value = presetGroup("preset").value;
  if (value === "quick" || value === "full") return value;
  throw new ConfigError("Choose Short or Full.");
}

function readConfig(): AxolotlConfig {
  const preset = PRESETS[selectedPreset()];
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

function definitionLevel(definition: CheckDefinition): CapabilityLevel {
  return definition.modes.includes("hosted") ? definition.hostedLevel : "unavailable";
}

function suiteLevel(definitions: CheckDefinition[]): CapabilityLevel {
  const levels = definitions.map(definitionLevel);
  if (levels.length > 0 && levels.every((level) => level === "available")) return "available";
  if (levels.length > 0 && levels.every((level) => level === "unavailable")) return "unavailable";
  return "limited";
}

function statusBadge(value: string): HTMLElement {
  const slug = value.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return node("span", `status-badge status-${slug}`, value);
}

function renderCapabilities(config: AxolotlConfig): void {
  const container = byId("capability-matrix");
  container.replaceChildren();
  for (const suite of SUITES) {
    const definitions = CHECK_DEFINITIONS.filter((definition) => definition.suite === suite && definition.scope === "fixture");
    const section = node("section", "capability-suite");
    const heading = node("div", "capability-heading");
    heading.append(node("h3", "", suiteLabels()[suite]), statusBadge(suiteLevel(definitions)));
    section.appendChild(heading);
    section.appendChild(node("p", "capability-selection", config.suites.includes(suite) ? "Selected for this run" : "Not selected for this run"));
    const details = panel(`Show ${definitions.length} checks`, "capability-details");
    const list = node("ul", "capability-list");
    for (const definition of definitions) {
      const item = node("li");
      const line = node("div", "capability-check");
      line.append(node("strong", "", definition.title), statusBadge(definitionLevel(definition)));
      item.appendChild(line);
      item.appendChild(node("p", "", definition.hostedReason));
      list.appendChild(item);
    }
    details.appendChild(list);
    section.appendChild(details);
    container.appendChild(section);
  }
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

function panel(title: string, className: string): HTMLElement {
  const element = node("m3e-expansion-panel", className);
  const header = node("span", "", title);
  header.slot = "header";
  element.appendChild(header);
  return element;
}

function scoreRing(score: number | null): HTMLElement {
  const wrapper = node("div", "score-ring");
  wrapper.setAttribute("role", "img");
  wrapper.setAttribute("aria-label", score === null ? "Score unknown" : `Score ${formatNumber(score)} of 100`);
  const ring = node("m3e-circular-progress-indicator");
  ring.setAttribute("aria-hidden", "true");
  ring.setAttribute("variant", "wavy");
  ring.setAttribute("max", "100");
  ring.setAttribute("value", String(score ?? 0));
  wrapper.append(ring, node("span", "", score === null ? "?" : String(Math.round(score))));
  return wrapper;
}

function actionButton(label: string, action: () => void): HTMLElement {
  const button = node("m3e-button", "", label);
  button.setAttribute("variant", "filled");
  button.setAttribute("size", "medium");
  button.addEventListener("click", action);
  return button;
}

function renderResults(): void {
  const container = byId("results-content");
  container.replaceChildren();
  setVisible("inspect-raw", currentResult !== null);
  if (!currentResult) {
    const empty = node("div", "empty-state");
    empty.append(node("h3", "", "No completed run"), node("p", "", "Configure and start a benchmark to see category results."));
    empty.appendChild(actionButton("Configure a run", () => showView("configure")));
    container.appendChild(empty);
    return;
  }
  const result = currentResult;
  const summary = node("section", "result-summary");
  summary.appendChild(node("h3", "", result.label));
  summary.appendChild(node("p", "", `Finished ${new Date(result.finishedAt).toLocaleString()}.`));
  const security = result.categories.filter((category) => category.suite === "security" && category.total > 0);
  const gate = security.length > 0 ? securityGate(result.categories) : "not-applicable";
  if (gate !== "not-applicable") {
    const gateLine = node("p", `gate-line gate-${gate}`);
    gateLine.append(node("strong", "", `Security gate: ${gate}`), document.createTextNode(" Security failures cannot be offset by speed."));
    summary.appendChild(gateLine);
  }
  if (storageWarning) summary.appendChild(node("p", "form-error", storageWarning));
  const scoringCopy = result.composite === null
    ? "No composite score or overall winner. Unknown results are excluded."
    : "Composite inputs are included. No overall winner is produced.";
  summary.appendChild(node("p", "", scoringCopy));
  container.appendChild(summary);

  const identifications = Object.entries(result.metadata.identifications ?? {});
  if (identifications.length > 0) {
    const identificationSection = panel("Engine identification", "identification-results");
    identificationSection.appendChild(node(
      "p",
      "",
      "Inferred from observable behavior. Optional labels are not used. Unknown means the evidence was weak or ambiguous."
    ));
    for (const [targetId, identification] of identifications) {
      const targetLabel = result.targets.find((target) => target.id === targetId)?.label ?? targetId;
      const section = node("section", "identification-result");
      const heading = node("div", "category-heading");
      heading.append(node("h4", "", targetLabel), statusBadge(identification.engine));
      section.appendChild(heading);
      section.appendChild(node(
        "p",
        "",
        `Confidence: ${Math.round(identification.confidence * 100)}/100. ${identification.reason}`
      ));
      if (identification.candidates.length > 0) {
        const details = panel("Supporting signals", "capability-details");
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
    heading.append(node("h3", "", suiteLabels()[category.suite]), statusBadge(category.gate));
    body.append(heading, scoreRing(category.score));
    const metrics = node("dl", "score-grid score-grid-primary");
    appendMetric(metrics, "Pass", String(category.passed));
    appendMetric(metrics, "Fail", String(category.failed));
    appendMetric(metrics, "Unknown", String(category.unknown));
    body.appendChild(metrics);
    const details = panel("More detail", "result-details");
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
  const issueSection = panel(`Issues and unknowns (${issues.length})`, "issue-list");
  if (issues.length === 0) {
    issueSection.appendChild(node("p", "", "No failed, challenged, partial, or unknown checks."));
  } else {
    const list = node("ul");
    for (const check of issues) {
      const item = node("li");
      const line = node("div", "issue-heading");
      line.append(node("strong", "", `${check.title}, iteration ${check.iteration}`), statusBadge(check.status));
      item.appendChild(line);
      item.appendChild(node("p", "", check.reason ?? "No reason was supplied. Inspect the raw result for actual values."));
      list.appendChild(item);
    }
    issueSection.appendChild(list);
  }
  container.appendChild(issueSection);
}

function renderRaw(): void {
  const hasResult = currentResult !== null;
  setVisible("raw-empty", !hasResult);
  setVisible("export-actions", hasResult);
  byId("raw-json").textContent = currentResult ? createReports(currentResult)["results.json"] : "";
  if (!hasResult) showMessage("export-status", "");
}

function reviewConfig(): void {
  if (running) return;
  try {
    pendingConfig = readConfig();
    clearMessages();
    renderCapabilities(pendingConfig);
    byId("consent-run-summary").textContent = `${pendingConfig.label}: ${pendingConfig.iterations} iterations, ${pendingConfig.suites.length} suites, ${pendingConfig.timeoutMs} ms timeout. Bundled fixtures only.`;
    consentBox().checked = false;
    showView("consent");
  } catch (error) {
    showMessage("config-error", errorText(error));
    showMessage("config-status", "");
  }
}

function progressEvent(event: RunnerEvent, config: AxolotlConfig, progress: { total: number; completed: number }): void {
  if (event.type === "planned") {
    progress.total = event.checkIds.length * config.iterations;
    byId("run-progress").setAttribute("max", String(Math.max(1, progress.total)));
    byId("progress-count").textContent = `Planned ${progress.total} checks`;
  } else if (event.type === "check-start") {
    // Freeze host animations while timing is measured.
    const timing = event.checkId.startsWith("performance-");
    byId("main").classList.toggle("measuring", timing);
    byId("run-progress").setAttribute("variant", timing ? "flat" : "wavy");
    byId("current-check").textContent = `Iteration ${event.iteration}: ${event.checkId}`;
  } else if (event.type === "check-end") {
    progress.completed += 1;
    byId("run-progress").setAttribute("value", String(progress.completed));
    byId("progress-count").textContent = `${progress.completed} of ${progress.total} checks completed`;
    byId("current-check").textContent = `${event.result.title}: ${event.result.status}`;
  }
}

async function startRun(config: AxolotlConfig): Promise<void> {
  if (running) return;
  running = true;
  storageWarning = "";
  const controller = new AbortController();
  activeController = controller;
  const runtime = new HostedRuntime(config, document.baseURI, COMMIT);
  const progress = { total: 0, completed: 0 };
  byId("run-progress").setAttribute("value", "0");
  byId("progress-count").textContent = "Preparing run";
  byId("current-check").textContent = "";
  setDisabled("cancel-button", false);
  byId("cancel-button").textContent = "Cancel run";
  showMessage("export-status", "");
  showView("progress");
  try {
    const result = await runBenchmark(config, runtime, {
      signal: controller.signal,
      repositoryCommit: COMMIT,
      onEvent: (event) => progressEvent(event, config, progress)
    });
    currentResult = result;
    try {
      saveStoredResult(result);
    } catch (error) {
      storageWarning = `The run completed but browser storage failed: ${errorText(error)}. Export the result before leaving this page.`;
    }
    renderResults();
    renderRaw();
    showView("results");
  } catch (error) {
    if (error instanceof RunnerCancelledError || controller.signal.aborted) {
      showMessage("config-error", "");
      showMessage("config-status", "Run cancelled. Incomplete results were not saved.");
    } else {
      showMessage("config-status", "");
      showMessage("config-error", `Run could not complete: ${errorText(error)}`);
    }
    showView("configure");
  } finally {
    await runtime.close();
    running = false;
    activeController = null;
    setDisabled("cancel-button", false);
    updateNav();
  }
}

function downloadReport(key: keyof ReportFiles, filename: string, type: string): void {
  if (!currentResult) {
    showMessage("export-status", "No completed result is available to export.");
    return;
  }
  const content = createReports(currentResult)[key];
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
  if (!window.confirm("Clear the completed Axolotl result from this browser?")) return;
  try {
    clearStoredResult();
    currentResult = null;
    storageWarning = "";
    renderResults();
    renderRaw();
    showView("results");
  } catch (error) {
    showMessage("export-status", `Could not clear browser storage: ${errorText(error)}`);
  }
}

byId("config-form").addEventListener("submit", (event) => {
  event.preventDefault();
  reviewConfig();
});

const presetChoice = presetGroup("preset");
let lastPreset: PresetName = "quick";
presetChoice.addEventListener("change", () => {
  const value = presetChoice.value;
  if (value === "quick" || value === "full") {
    lastPreset = value;
    applyPreset(value);
    return;
  }
  // Filter chips can be toggled off; a run always needs a variant.
  const chip = presetChoice.querySelector<HTMLElementTagNameMap["m3e-filter-chip"]>(`[value="${lastPreset}"]`);
  if (chip) chip.selected = true;
});

byId("back-configure").addEventListener("click", () => showView("configure"));
byId("privacy-back").addEventListener("click", () => showView("configure"));
byId("inspect-raw").addEventListener("click", () => {
  renderRaw();
  showView("raw");
});
byId("raw-back-results").addEventListener("click", () => {
  renderResults();
  showView("results");
});
byId("start-button").addEventListener("click", () => {
  if (!pendingConfig) {
    showView("configure");
    return;
  }
  if (!consentBox().checked) {
    showMessage("consent-error", "Consent is required before the benchmark can start.");
    return;
  }
  showMessage("consent-error", "");
  void startRun(pendingConfig);
});
byId("cancel-button").addEventListener("click", () => {
  if (!activeController) return;
  setDisabled("cancel-button", true);
  byId("cancel-button").textContent = "Cancelling";
  byId("progress-count").textContent = "Cancelling run";
  activeController.abort();
});
byId("clear-results").addEventListener("click", clearResults);

const downloads: Array<{ id: string; key: keyof ReportFiles; filename: string; type: string }> = [
  { id: "download-json", key: "results.json", filename: "axolotl-results.json", type: "application/json;charset=utf-8" },
  { id: "download-jsonl", key: "runs.jsonl", filename: "axolotl-runs.jsonl", type: "application/x-ndjson;charset=utf-8" },
  { id: "download-csv", key: "results.csv", filename: "axolotl-results.csv", type: "text/csv;charset=utf-8" },
  { id: "download-markdown", key: "results.md", filename: "axolotl-results.md", type: "text/markdown;charset=utf-8" }
];
for (const download of downloads) {
  byId(download.id).addEventListener("click", () => downloadReport(download.key, download.filename, download.type));
}

for (const button of document.querySelectorAll<HTMLElement>("[data-view]")) {
  button.addEventListener("click", () => {
    if (running) return;
    const value = button.dataset.view as ViewName | undefined;
    if (!value || !VIEW_NAMES.has(value) || value === "consent" || value === "progress") return;
    if (value === "results") renderResults();
    if (value === "raw") renderRaw();
    showView(value);
  });
}

initLook(byId("theme"), byId("seed-button"), byId("scheme-button"));
applyPreset("quick");
renderResults();
renderRaw();
showView("configure", false);
