# Axolotl

## What Axolotl is and why it exists

Axolotl is an engine-agnostic benchmark for web proxy behavior. It runs versioned fixtures and one shared TypeScript scoring core through a Playwright CLI and a static browser app. It measures compatibility, fidelity, security and containment, redirects, iframes, reliability, and performance without declaring an overall winner.

The native or direct run is a reference baseline. Proxy results stay separate by category, and unavailable evidence remains `unknown` instead of becoming zero.

## Quick start commands

Use Node.js 24 or newer and npm. Install the pinned dependencies, create a safe local configuration, and run the bundled fixtures:

```bash
npm ci
npx axolotl init
npx axolotl run
```

The CLI uses Playwright Chromium. If the pinned browser is missing, the CLI attempts to install it. On an offline machine, install it before running with `npx playwright install chromium`.

Run the local web UI after building it:

```bash
npm run build
npx axolotl serve
```

`serve` prints the loopback web UI, two fixture origins, and the controlled leak catcher. Stop it with Ctrl+C. `npm run build:web` writes the static app to `dist/web` with relative asset paths for a GitHub Pages project subpath. The Pages workflow is disabled while the repository is private.

## Configuration example

`axolotl.config.example.json` contains the safe defaults. An empty `targets` array means bundled local fixtures only.

```json
{
  "label": "local-run",
  "targets": [],
  "suites": [
    "fidelity",
    "redirects",
    "iframes",
    "security",
    "reliability",
    "performance"
  ],
  "iterations": 3,
  "timeoutMs": 15000,
  "maxRedirects": 10,
  "concurrency": 1,
  "output": "./axolotl-results",
  "externalTargets": false
}
```

External targets require both `externalTargets: true` and `externalConsent: true`. The `--allow-external` flag supplies both for one explicit invocation. The CLI prints the planned targets, suites, and network activity before using them. Only the optional document observation runs against an external URL. Other selected fixture procedures remain visible as `unknown` and do not execute.

```bash
npx axolotl run --config ./axolotl.config.json
npx axolotl run --url https://example.com --suite fidelity --allow-external
npx axolotl run --iterations 5 --label my-proxy
npx axolotl serve
```

## CLI and hosted capability matrix

| Suite | CLI | Hosted static app |
| --- | --- | --- |
| Fidelity and compatibility | Controlled browser fixtures, modules, workers, service workers, WebAssembly, fetch, XHR, forms, storage, WebSocket, downloads, uploads, streams, and ranges | Bundled iframe checks. WebSocket, controlled download and upload endpoints, streams, and ranges are `unknown` |
| Redirects | Raw 301, 302, 303, 307, and 308 probes, relative and cross-origin locations, loops, methods, fragments, headers, meta refresh, and JavaScript redirects | Meta and JavaScript destination checks. Complete chains, raw headers, and credential observations are `unknown` |
| Iframes | Same-origin and cross-origin frames, nested frames, srcdoc, sandbox flags, top navigation, openers, postMessage, CSP, X-Frame-Options, and storage | Same-origin, srcdoc, sandbox, postMessage, and storage checks are limited by browser policy. Second-origin, top-navigation, CSP, and X-Frame-Options evidence is `unknown` |
| Security and containment | Controlled leak catcher, origin checks, raw security headers, CORS, service-worker scope, cache separation, and URL parser cases | Parser and service-worker scope checks where permitted. Leak catching, raw headers, CORS, cache separation, and cross-origin host access are `unknown` |
| Reliability | Timeouts, DNF, JavaScript errors, retries, partial content, and controlled challenge classification | Timeout, error, and controlled challenge checks. Retry and partial-content probes are `unknown` |
| Performance | First and second load, SPA routing, resource timing, and available paint metrics | Iframe load, reload, SPA, and resource entries. Paint, process CPU, memory, and throughput can be `unknown` |
| Optional real-site document | User-configured URL with both consent switches and a native baseline first | Unavailable because static mode cannot establish a direct baseline |

The hosted app shows this matrix before consent. It uses bundled fixtures in the current browsing context and never constructs engine-specific proxy URLs.

## Scoring methodology

The CLI and hosted app consume the same registry, runner, result schema, and scoring functions. Engine adapters supply a proxy URL and lifecycle only. They do not change measurements or scoring.

| Status | Meaning |
| --- | --- |
| `pass` | The documented fixture expectation passed |
| `partial` | Only part of the expectation or measurement passed |
| `fail` | An observed result did not meet the expectation |
| `challenge` | A controlled challenge or access restriction was classified separately |
| `boot-fail` | The browser or runtime could not start the check |
| `dnf` | The check did not finish before its deadline |
| `unknown` | Evidence is unavailable or cannot be trusted |
| `not-applicable` | The check does not apply to this target or context |

Category scores use arithmetic means across scored iterations: `pass` is 1, `partial` is 0.5, and `fail`, `boot-fail`, and `dnf` are 0. The mean is published on a 0 to 100 scale. Challenges, unknowns, not-applicable results, and explicitly unscored checks are excluded but remain in the raw reports. A proxy check with an invalid paired native baseline is also excluded. A documented fixture expectation can support a check when no baseline exists.

Timing reports show medians, ranges, and sample counts for available durations. Normalized speed ratios use geometric means of valid positive baseline and target pairs. Run order rotates with a recorded seed. Reports publish raw failures, DNF, retries, unknowns, configuration, versions, metadata, and run order. No winner is declared from the default reports.

Security and containment is a separate gate. A security failure cannot be offset by speed or another category.

An optional composite is available only through explicit configuration:

```json
{
  "composite": {
    "weights": {
      "fidelity": 1,
      "performance": 3
    }
  }
}
```

The published formula is `sum(weight * categoryScore) / sum(weight)`. Weights are normalized by their sum, and category scores use the 0 to 100 scale. Every configured input must have a numeric score. Security evidence must pass, otherwise the composite is withheld. Native targets are excluded from composite targets. The result publishes the formula, normalization, raw and normalized weights, inputs, and gate reasons. The default `composite` value is `null`, and no overall winner is produced.

## Privacy and consent behavior

Local runs use loopback fixture servers on two controlled origins and a controlled leak catcher. External requests need both consent switches. The plan is printed before external network activity. The CLI does not log in, solve challenges, or bypass protections.

Cookies, authorization headers, API keys, tokens, passwords, and credentials are redacted in generated reports by default. Results go to the configured local output directory. Local configuration, results, logs, caches, and downloaded engines are ignored by Git.

Hosted mode asks for consent before running. The consent view lists collected signals, bundled targets, fixture storage, local result storage, and export behavior. A completed result stays under `axolotl.results.v1` in browser local storage unless you clear it. Clear results removes only that saved result. Fixture cookies, storage, service workers, and cache entries can persist under browser policy. JSON, JSONL, CSV, and Markdown downloads are created on demand and do not clear browser storage. Nothing is uploaded, and there are no accounts, trackers, telemetry, or hosted result database. Hosted mode never asks for proxy passwords or secrets.

## Known limitations

- The CLI browser runtime currently uses Chromium. Other browser runtimes are not implemented.
- Automated axe and Lighthouse audits are not bundled. Current accessibility evidence comes from Playwright checks and manual light, dark, keyboard, contrast, touch-target, and 320px layout audits.
- Only the `configured-proxy` adapter is included. No proxy engine is bundled or downloaded into the repository.
- Hosted iframes are clipped and validated with source, origin, and run tokens. They are not isolated JavaScript worlds or fresh browser contexts. Proxy hooks can affect the harness and timing.
- Hosted mode cannot provide raw response headers, complete redirect chains, network leak catching, process CPU and memory, external targets, or direct-versus-proxy baselines. These measurements are `unknown` and excluded from scoring.
- TLS, WebRTC, DNS, and IP leak measurements are not implemented. WebRTC, DNS, and IP checks need explicit consent and controlled fixtures before they can be added.
- CPU, memory, and throughput remain `unknown` when a standard adapter does not expose them.
- The optional real-site CLI check records only document status, title, and final URL. Other selected external fixture procedures stay visible as `unknown` and do not execute. It does not log in or bypass a challenge.
- Composite results are withheld when security evidence is incomplete or any configured input lacks a numeric score.

## Roadmap

- Expand controlled fixture coverage and add browser and engine adapters without changing the scoring core.
- Add TLS and explicitly consented WebRTC, DNS, or IP checks only with controlled fixtures.
- Add pinned axe and Lighthouse automation to CI.
- Publish the repository and enable Pages only after every release gate passes and the owner approves a project license.

## Constraints

- The repository remains private during development. Pages stays disabled until the public release gate passes.
- Do not publish secrets, credentials, local results, logs, downloaded engines, or private test data.
- Security vectors target controlled fixtures. Third-party attack vectors require explicit authorization.
- CAPTCHA solving, anti-bot bypass, stealth scoring, and covert engine fingerprinting are out of scope.
- Use Node.js 24 or newer, one package manifest, one lockfile, and `@m3e/web` with `m3e-*` components only.
- CLI exit codes are 0 for a completed run, 2 for configuration errors, and 1 for harness errors. `--strict` can return 1 for required check failures.

## Credits and license

Methodology inspiration comes from [BrowserBench](https://browserbench.org/), [WebKit Speedometer](https://github.com/WebKit/Speedometer), and the [STomp/powerMouse benchmark approach](https://github.com/Fracital/powerMouse/blob/509f46c31800e4406c3d6f4b64ea8d51d295f490/bench/README.md). No code, fixtures, text, or assets are copied from those projects.

The UI uses `@m3e/web` 2.16.0. Google Sans Flex is self-hosted under the SIL Open Font License. See the [font license](public/licenses/Google-Sans-Flex-OFL.txt). Playwright, Vite, Vitest, and TypeScript provide the runtime and verification tools.

No project license has been approved or added. Public release is blocked until the owner approves a license and the repository contains a `LICENSE` file.
