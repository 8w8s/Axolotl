import { SUITES } from "./types.js";
import type {
  CapabilityLevel,
  CheckDefinition,
  CheckScope,
  ProcedureId,
  RunMode,
  SuiteId
} from "./types.js";

interface DefinitionOptions {
  scope?: CheckScope;
  modes?: RunMode[];
  capabilities?: string[];
  scored?: boolean;
  hostedLevel?: CapabilityLevel;
  hostedReason?: string;
}

function define(
  id: string,
  suite: SuiteId,
  title: string,
  description: string,
  procedure: ProcedureId,
  fixture: string,
  expectation: string,
  options: DefinitionOptions = {}
): CheckDefinition {
  return {
    id,
    suite,
    title,
    description,
    procedure,
    fixture,
    expectation,
    scope: options.scope ?? "fixture",
    modes: options.modes ?? ["cli", "hosted"],
    capabilities: options.capabilities ?? [],
    scored: options.scored ?? true,
    hostedLevel: options.hostedLevel ?? "unavailable",
    hostedReason: options.hostedReason ?? "This measurement needs local raw protocol or process access"
  };
}

export const CHECK_DEFINITIONS: CheckDefinition[] = [
  define("fidelity-dom", "fidelity", "DOM and URL fidelity", "Check HTML, CSS, JavaScript and relative URL resolution against the fixture.", "dom-fidelity", "fidelity.html", "HTML, CSS, JavaScript and relative URL values match the fixture", { hostedLevel: "available", hostedReason: "Runs in an iframe in the current browsing context", capabilities: ["dom", "javascript"] }),
  define("fidelity-module-worker", "fidelity", "Modules and workers", "Load an ES module and request a value from a dedicated worker.", "module-worker", "module.html", "Module export and worker response equal fixture values", { hostedLevel: "limited", hostedReason: "Worker and module loading can be rewritten by the current proxy", capabilities: ["modules", "workers"] }),
  define("fidelity-fetch-xhr", "fidelity", "Fetch and XHR", "Read the same JSON fixture with fetch and XMLHttpRequest.", "fetch-xhr", "fetch.html", "Fetch and XHR both return the fixture payload", { hostedLevel: "available", hostedReason: "Runs with browser fetch and XHR", capabilities: ["fetch", "xhr"] }),
  define("fidelity-forms-storage", "fidelity", "Forms, cookies and storage", "Observe form encoding, cookie visibility and local storage in a fresh fixture context.", "forms-storage", "forms.html", "Form, cookie and storage observations match the fixture", { hostedLevel: "limited", hostedReason: "Cookie and storage behavior depends on browser and proxy policy", capabilities: ["forms", "cookies", "storage"] }),
  define("fidelity-postmessage-history", "fidelity", "postMessage and history", "Check message origins and history state during an SPA route change.", "postmessage-history", "history.html", "postMessage origin and SPA history state are preserved", { hostedLevel: "limited", hostedReason: "The harness can be affected by proxy message hooks", capabilities: ["postmessage", "history"] }),
  define("fidelity-service-worker", "fidelity", "Service worker scope", "Register a fixture service worker and observe its controlled scope.", "service-worker", "sw.html", "Service worker registration and scope match the fixture", { hostedLevel: "limited", hostedReason: "Service workers are optional and need a secure context", capabilities: ["service-workers", "secure-context"] }),
  define("fidelity-wasm", "fidelity", "WebAssembly", "Instantiate a small WebAssembly module from bytes and by streaming it, then call its export.", "wasm", "wasm.html", "WebAssembly export returns 42", { hostedLevel: "available", hostedReason: "Runs with the browser WebAssembly API", capabilities: ["wasm"] }),
  define("fidelity-url-masking", "fidelity", "URLs read back unchanged", "Set relative URLs in markup and script, then read them back along with the document URL and error stack.", "url-masking", "urls.html", "Attributes, resolved URLs and stack traces show the page's own URLs", { hostedLevel: "available", hostedReason: "Runs in an iframe in the current browsing context", capabilities: ["dom"] }),
  define("fidelity-script-rewrite", "fidelity", "Scripts keep their meaning", "Use names, strings, function source, eval and dynamic import that URL rewriters tend to mangle.", "script-rewrite", "rewrite.html", "Script behaves and reads exactly as written", { hostedLevel: "available", hostedReason: "Runs in an iframe in the current browsing context", capabilities: ["javascript", "modules"] }),
  define("fidelity-integrity", "fidelity", "Subresource integrity", "Load and fetch a script pinned by its SHA-384 hash.", "integrity", "integrity.html", "The pinned script arrives byte for byte with its integrity attribute intact", { hostedLevel: "available", hostedReason: "Runs in an iframe in the current browsing context", capabilities: ["javascript"] }),
  define("fidelity-blob-data", "fidelity", "Blob and data URLs", "Fetch blob and data URLs, import a data module and start a blob worker.", "blob-data", "blob.html", "Blob and data URLs load and the blob worker answers", { hostedLevel: "limited", hostedReason: "Worker loading can be rewritten by the current proxy", capabilities: ["workers", "modules"] }),
  define("fidelity-http-cookies", "fidelity", "HTTP cookies", "Receive cookies from the server, send them back and confirm HttpOnly stays hidden from script.", "http-cookies", "cookies.html", "Both cookies return to the server and only the plain one is readable by script", { modes: ["cli"], hostedLevel: "unavailable", hostedReason: "Static hosting cannot set or observe cookie headers", capabilities: ["cookies"] }),
  define("fidelity-event-stream", "fidelity", "Live event stream", "Receive a server-sent event while its response is still open.", "event-stream", "events.html", "The event is delivered before the response ends", { modes: ["cli"], hostedLevel: "unavailable", hostedReason: "Static hosting cannot hold a response open", capabilities: ["streams"] }),
  define("fidelity-websocket", "fidelity", "WebSocket", "Open a controlled WebSocket echo connection.", "websocket", "websocket.html", "WebSocket echo returns the fixture payload", { modes: ["cli"], hostedLevel: "unavailable", hostedReason: "Static hosting does not provide the controlled WebSocket echo server", capabilities: ["websocket"] }),
  define("fidelity-download-upload", "fidelity", "Downloads and uploads", "Verify a fixture download and an upload body.", "download-upload", "upload.html", "Download and upload bodies match the fixture", { modes: ["cli"], hostedLevel: "unavailable", hostedReason: "Static hosting cannot observe the controlled upload and download endpoints", capabilities: ["downloads", "uploads"] }),
  define("fidelity-streams-range", "fidelity", "Streams and range requests", "Read a streamed response and request a byte range.", "streams-range", "range.html", "Stream chunks and range response match the fixture", { modes: ["cli"], hostedLevel: "unavailable", hostedReason: "Static hosting does not provide the controlled stream and range endpoints", capabilities: ["streams", "range"] }),

  define("redirect-status", "redirects", "Redirect status semantics", "Exercise 301, 302, 303, 307 and 308 responses with controlled requests.", "redirect-status", "redirect", "301, 302, 303, 307 and 308 preserve documented method and body semantics", { modes: ["cli"], capabilities: ["raw-http", "redirects"] }),
  define("redirect-relative", "redirects", "Relative Location values", "Follow a relative Location value and compare the resolved URL.", "redirect-relative", "redirect", "Relative Location resolves against the fixture URL", { modes: ["cli"], capabilities: ["raw-http", "redirects"] }),
  define("redirect-cross-origin", "redirects", "Cross-origin redirects", "Follow a redirect between the two controlled fixture origins.", "redirect-cross-origin", "redirect", "Cross-origin redirect reaches only the second controlled origin", { modes: ["cli"], capabilities: ["raw-http", "two-origins"] }),
  define("redirect-loop", "redirects", "Redirect loops and hop limits", "Stop a controlled loop at the configured maximum hop count.", "redirect-loop", "redirect", "Loop stops at maxRedirects and reports the chain", { modes: ["cli"], capabilities: ["raw-http", "redirects"] }),
  define("redirect-method", "redirects", "Redirect method and body", "Compare POST body and method behavior across redirect statuses.", "redirect-method", "redirect", "Method and body changes follow the fixture expectation", { modes: ["cli"], capabilities: ["raw-http", "redirects"] }),
  define("redirect-fragment", "redirects", "Redirect fragments", "Check fragment inheritance and explicit fragment replacement.", "redirect-fragment", "redirect", "Fragment behavior matches the URL fixture", { modes: ["cli"], capabilities: ["raw-http", "redirects"] }),
  define("redirect-headers", "redirects", "Redirect headers and credentials", "Observe Referer, Origin and credential stripping on cross-origin redirects.", "redirect-headers", "redirect", "Sensitive headers are stripped on the cross-origin hop", { modes: ["cli"], capabilities: ["raw-http", "headers", "redaction"] }),
  define("redirect-meta-js", "redirects", "Meta and JavaScript redirects", "Load original meta refresh and JavaScript redirect fixtures.", "redirect-meta-js", "meta-redirect.html", "Meta and JavaScript redirects reach the fixture destination", { hostedLevel: "limited", hostedReason: "The final page can be observed, but the complete redirect chain cannot", capabilities: ["dom", "redirects"] }),

  define("iframe-srcdoc", "iframes", "srcdoc frames", "Load an original srcdoc fixture and read its message.", "iframe-srcdoc", "frame.html", "srcdoc frame returns the expected fixture value", { hostedLevel: "available", hostedReason: "Runs in a nested iframe", capabilities: ["iframes", "srcdoc"] }),
  define("iframe-origin", "iframes", "Frame origin isolation", "Compare same-origin and cross-origin frame access.", "iframe-origin", "frame.html", "Same-origin access works and cross-origin access is isolated", { hostedLevel: "limited", hostedReason: "Only same-origin frames are bundled in static mode", capabilities: ["iframes", "origins"] }),
  define("iframe-sandbox", "iframes", "Sandbox flags", "Check script and same-origin sandbox restrictions.", "iframe-sandbox", "frame.html", "Sandbox flags enforce the documented fixture behavior", { hostedLevel: "limited", hostedReason: "Sandbox results depend on the embedding context", capabilities: ["iframes", "sandbox"] }),
  define("iframe-top-opener", "iframes", "Top navigation and openers", "Observe top navigation, popups and window.opener without external targets.", "iframe-top-opener", "frame.html", "Top navigation and opener behavior match the fixture", { modes: ["cli"], capabilities: ["iframes", "popups"] }),
  define("iframe-postmessage", "iframes", "Frame postMessage origins", "Verify that a child message carries the expected origin.", "iframe-postmessage", "frame.html", "postMessage origin checks accept only the fixture origin", { hostedLevel: "available", hostedReason: "Runs with nested fixture frames", capabilities: ["iframes", "postmessage"] }),
  define("iframe-csp-xfo", "iframes", "Frame embedding headers", "Check CSP frame-ancestors and X-Frame-Options fixture responses.", "iframe-csp-xfo", "frame.html", "CSP and X-Frame-Options preserve the fixture policy", { modes: ["cli"], capabilities: ["headers", "csp", "iframes"] }),
  define("iframe-storage", "iframes", "Frame storage and cookies", "Observe storage and cookie partitioning in fixture frames.", "iframe-storage", "frame.html", "Frame storage behavior matches the browser fixture expectation", { hostedLevel: "limited", hostedReason: "Storage partitioning depends on browser policy", capabilities: ["iframes", "storage", "cookies"] }),

  define("security-leak", "security", "Controlled leak catcher", "Attempt a direct request to a loopback leak catcher and compare native and proxied containment.", "security-leak", "leak.html", "The native request reaches the catcher and a proxied direct request does not bypass containment", { modes: ["cli"], capabilities: ["leak-catcher", "controlled-fixture"] }),
  define("security-origin", "security", "Origin and host page isolation", "Check that a fixture frame cannot read the host page across origins.", "security-origin", "frame.html", "Cross-origin host page access is denied", { hostedLevel: "limited", hostedReason: "Only same-origin host access is observable in static mode", capabilities: ["origins", "iframes"] }),
  define("security-headers", "security", "CSP, COOP and COEP", "Verify controlled CSP, COOP and COEP response headers.", "security-headers", "headers", "Security headers match the controlled fixture", { modes: ["cli"], capabilities: ["raw-http", "headers"] }),
  define("security-cors", "security", "CORS and credentials", "Check CORS and credential behavior against controlled origins.", "security-cors", "cors", "CORS and credential behavior match the fixture", { modes: ["cli"], capabilities: ["raw-http", "cors"] }),
  define("security-service-worker-scope", "security", "Service worker containment", "Check that a fixture service worker cannot exceed its allowed scope.", "security-service-worker-scope", "sw.html", "Service worker scope stays within the fixture path", { hostedLevel: "limited", hostedReason: "Service worker registration is optional in hosted mode", capabilities: ["service-workers", "scope"] }),
  define("security-cache", "security", "Cache separation", "Check fixture cache keys and partition behavior.", "security-cache", "cache", "Cache entries remain separated by the fixture origin", { modes: ["cli"], capabilities: ["cache", "two-origins"] }),
  define("security-parser", "security", "URL parser differentials", "Compare controlled URL parser edge cases with the fixture expectation.", "security-parser", "parser", "URL parser results match the documented fixture cases", { hostedLevel: "available", hostedReason: "Runs with the browser URL parser on original test strings", capabilities: ["url-parser"] }),

  define("reliability-timeout", "reliability", "Timeouts and DNF", "Apply the configured timeout to a controlled slow fixture.", "reliability-timeout", "slow", "Slow fixture is classified as timeout or DNF, not a pass", { hostedLevel: "limited", hostedReason: "The hosted runner can time out an iframe but cannot measure process health", capabilities: ["timeouts"] }),
  define("reliability-errors", "reliability", "JavaScript errors", "Capture fixture JavaScript errors and unhandled rejections.", "reliability-errors", "errors.html", "Fixture errors are captured and classified", { hostedLevel: "available", hostedReason: "Runs with browser error listeners in an iframe", capabilities: ["javascript", "errors"] }),
  define("reliability-retry-partial", "reliability", "Retries and partial content", "Exercise a controlled retry and a truncated response.", "reliability-retry-partial", "retry", "Retry and partial content are reported separately", { modes: ["cli"], capabilities: ["raw-http", "retries"] }),
  define("reliability-classification", "reliability", "Challenge classification", "Classify a controlled challenge fixture separately from proxy failure.", "reliability-classification", "challenge", "Controlled challenge is labeled challenge", { hostedLevel: "limited", hostedReason: "Hosted mode cannot distinguish every proxy challenge from a fixture response", capabilities: ["classification"] }),

  define("performance-load", "performance", "Load timing", "Measure load time and available paint metrics on the same fixture.", "performance-load", "performance.html", "First and second load plus available paint metrics are recorded without substituting zero", { hostedLevel: "limited", hostedReason: "Paint metrics depend on browser support and proxy hooks", capabilities: ["timing", "paint"] }),
  define("performance-spa", "performance", "SPA routing time", "Measure a fixture history route transition.", "performance-spa", "spa.html", "SPA route timing is recorded with its sample count", { hostedLevel: "limited", hostedReason: "Routing time can include proxy and harness overhead", capabilities: ["history", "timing"] }),
  define("performance-resources", "performance", "Transferred resources", "Measure fixture resource sizes and mark CPU and memory unavailable when not exposed.", "performance-resources", "performance.html", "Resource bytes are recorded and unavailable process metrics stay unknown", { hostedLevel: "limited", hostedReason: "Raw transferred bytes, CPU and memory are not consistently exposed", capabilities: ["resources", "timing"] }),

  define("external-document", "fidelity", "Optional real-site document", "Load only a user configured URL after explicit consent and compare a direct baseline.", "external-document", "external", "User configured document is reported with challenges separated from proxy failures", { scope: "external", modes: ["cli"], scored: false, hostedLevel: "unavailable", hostedReason: "Static mode cannot establish the required direct baseline", capabilities: ["external-consent", "user-target"] })
];

export function definitionsForSuites(suites: SuiteId[], mode: RunMode, includeExternal = false): CheckDefinition[] {
  return CHECK_DEFINITIONS.filter((definition) =>
    suites.includes(definition.suite) &&
    definition.modes.includes(mode) &&
    (includeExternal || definition.scope === "fixture")
  );
}

export function definitionById(id: string): CheckDefinition {
  const definition = CHECK_DEFINITIONS.find((candidate) => candidate.id === id);
  if (!definition) throw new Error(`Unknown check definition: ${id}`);
  return definition;
}

export function suiteLabels(): Record<SuiteId, string> {
  return {
    fidelity: "Fidelity and compatibility",
    redirects: "Redirects",
    iframes: "Iframes",
    security: "Security and containment",
    reliability: "Reliability",
    performance: "Performance"
  };
}

export function validateRegistry(): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const definition of CHECK_DEFINITIONS) {
    if (ids.has(definition.id)) errors.push(`Duplicate check id: ${definition.id}`);
    ids.add(definition.id);
    if (!SUITES.includes(definition.suite)) errors.push(`Unknown suite: ${definition.id}`);
    if (!definition.expectation) errors.push(`Missing expectation: ${definition.id}`);
    if (definition.hostedLevel !== "unavailable" && !definition.hostedReason) {
      errors.push(`Missing hosted reason: ${definition.id}`);
    }
  }
  return errors;
}
