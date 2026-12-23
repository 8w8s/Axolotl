# Security and privacy threat model

## Scope and assets

Axolotl runs controlled web fixtures through a local CLI or a static browser page. The assets are, in order of impact:

1. User credentials, cookies, proxy passwords, tokens, and private configuration.
2. The user's browser origin, local storage, and loopback services.
3. Result integrity, including native baselines, raw failures, and category scores.
4. Availability of the local fixture servers, browser, and CLI process.
5. Repository confidentiality while the project is private.

The benchmark does not handle payments, accounts, a hosted results database, or a public leaderboard.

## Architecture and trust boundaries

The CLI starts two loopback fixture origins and a loopback leak catcher. Playwright drives Chromium. A configured proxy adapter can supply a proxy URL, but it does not participate in scoring. Raw HTTP probes and browser observations cross from the harness into the selected target. Reports cross from the harness into local files.

The hosted app loads bundled fixtures into clipped iframes. Fixture results return through `postMessage`. The app checks the message source window, origin, fixture marker, run token, and request ID. Results stay in browser local storage under `axolotl.results.v1` unless the user clears the saved result. Exporting creates a local download and does not clear browser storage. Fixture cookies, storage, service workers, and cache entries can persist under browser policy.

Engine identification reads current-tab properties, DOM and resource URLs, fetch-visible headers and redirects, controlled response bodies, and CLI HTTP evidence through the configured forward proxy. It does not read local storage or engine folders for identification. Each collected response body is capped at 262144 bytes. A response without a readable body stream contributes an empty body. Only inferred candidates, signal names, confidence, and reasons enter reports. Raw identification evidence is not persisted.

Trust changes at these boundaries:

- Loopback fixture server to browser or raw HTTP client.
- Browser to a user-configured proxy or external target.
- Identification collector to the current tab and configured proxy.
- Fixture iframe to hosted parent through `postMessage`.
- Harness to report files, browser storage, and downloaded exports.
- Local configuration and engine adapters to the user's operating system account.

Loopback listeners bind to `127.0.0.1`, not to all interfaces. External targets require both `externalTargets: true` and `externalConsent: true`, or the explicit `--allow-external` invocation flag.

## STRIDE threats

| Category | Threat and asset at risk | Likelihood and impact | Priority |
| --- | --- | --- | --- |
| Spoofing | A malicious proxy or rewritten fixture impersonates a controlled origin and supplies false observations, corrupting result integrity. | Medium likelihood, high impact | High |
| Tampering | A proxy changes fixture HTML, headers, redirects, scripts, or messages so a check measures the proxy's rewrite instead of the original fixture. | High likelihood, high impact | High |
| Repudiation | A result lacks run order, configuration hash, versions, timestamps, or raw failures, making a disputed score hard to audit. | Medium likelihood, medium impact | Medium |
| Information disclosure | Credentials in proxy URLs, headers, cookies, fixture echoes, logs, or exports leak to reports, browser storage, or Git. | Medium likelihood, critical impact | High |
| Denial of service | Redirect loops, slow fixtures, large request bodies, WebSocket frames, or a stuck browser exhaust time, memory, or connections. | Medium likelihood, high impact | High |
| Elevation of privilege | A fixture or adapter escapes its intended browser or loopback boundary, reads the host page, reaches unrelated local services, or executes with the user's OS privileges. | Low to medium likelihood, critical impact | High |

## Mitigations

1. Keep fixtures original and controlled. Serve them from two explicit loopback origins and keep the leak catcher separate.
2. Require two consent switches for external targets and print the planned targets and network activity before external requests. Hosted mode currently accepts bundled fixtures only.
3. Validate configuration at the trust boundary. Restrict URLs to HTTP and HTTPS, bound iterations, timeouts, redirects, concurrency, viewport values, and composite weights, and reject unknown adapters.
4. Bind local servers to loopback. Limit fixture request bodies to 1 MiB, bound redirect hops, identification collection, and check deadlines, support cancellation, and close browser contexts, adapters, and servers in `finally` paths.
5. Validate hosted messages by source window, origin, run token, fixture marker, and request ID. Use a fresh iframe per check where possible and record that browser contexts, storage, cookies, and cache are not fresh.
6. Redact cookies, authorization headers, proxy authorization, API keys, tokens, passwords, credentials, and URL userinfo in generated reports by default. Keep local configuration and results out of Git with `.gitignore`.
7. Publish the configuration hash, run order and seed, versions, timestamps, raw failures, exclusions, and unknown reasons. Keep native baselines separate from proxy targets and withhold scores when evidence is invalid.
8. Treat security and containment as a gate. Do not allow an optional composite to offset a failed or unknown security gate.
9. Keep the repository private and Pages disabled until the release review, license approval, and all verification gates pass. Do not commit secrets, local results, logs, downloaded engines, or private test data.
10. Keep raw identification evidence out of reports. Publish only inferred candidates, signal names, confidence, and reasons. Never use local storage or engine folders as identification signals.

## Residual risks and assumptions

A proxy is an active man-in-the-middle by design. It can rewrite same-origin hosted HTML, JavaScript, messages, storage behavior, and timing. A hosted iframe is not a security boundary against a malicious same-origin proxy rewrite. The source, origin, and run-token checks reduce accidental or cross-origin message confusion, but they cannot prove fixture integrity against the proxy being measured. Hosted results therefore describe the current browsing context, not an isolated-world measurement.

The CLI trusts the local user, local configuration, Playwright, Chromium, and any adapter code. The included `configured-proxy` adapter only returns its configured URL and has no install hook. Future adapters that install or start software inherit the user's OS privileges and need their own review. A user who deliberately consents to a malicious external target can still expose that target to local network reachability and browser data allowed by the browser.

Redaction is defensive, not a guarantee that every possible secret format is recognized. Users must not put secrets in fixture data, labels, URLs, or external response bodies. Browser storage and downloaded exports remain on the user's device and are protected only by that device and browser profile.

Engine identification is inference, not proof. A proxy can rewrite or suppress the signals the collector reads, and configurable helpers or shared dependencies can create ambiguous matches. Hosted evidence is exposed to the engine being measured. Results retain candidates and confidence, and weak or ambiguous evidence remains `unknown`.

Raw HTTPS requests through a forward proxy and TLS identification collection are not implemented. Fetch-visible headers and final URLs can support identification, but they are not a complete raw network trace.

## Testing scope

Targets are the bundled loopback fixtures, the controlled leak catcher, and explicit user-configured targets after both consent switches are enabled. The optional real-site check loads a document and records limited document observations. Controlled fixture procedures selected for an external target return `unknown` without executing.

Engine fingerprinting is in scope for the observable identification behavior described above. It does not use local storage, inspect engine folders, or require a declared engine name.

This model must be revisited when adapters, identification detectors, external-target support, hosted fixture delivery, or result storage changes.
