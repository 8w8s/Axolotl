# Axolotl

Axolotl is a benchmark for web proxy behavior. It runs one set of TypeScript checks through a Playwright CLI and a static browser app. Use it to compare a direct baseline with a configured proxy, then inspect category scores and raw observations. It does not declare an overall winner.

Unavailable evidence stays `unknown`. It does not silently become a zero.

## Run the CLI

You need Node.js 24 or newer and npm. Install the locked dependencies and Chromium, then create a local config and run the bundled fixtures:

```bash
npm ci
npx axolotl init
npx axolotl run
```

The CLI uses Playwright Chromium. If the pinned browser is missing, it attempts to install it.

Reports go to `./axolotl-results` in JSON, JSONL, CSV, and Markdown. The default config uses loopback fixtures only.

To try the browser UI:

```bash
npm run build
npx axolotl serve
```

Open the loopback URL printed in the terminal. The UI asks for consent before it runs and exports the same four report formats. `npm run build:web` writes the static app to `dist/web`.

## Configuration

`npx axolotl init` writes `axolotl.config.json`. See `axolotl.config.example.json` for the safe defaults.

External targets need both `externalTargets: true` and `externalConsent: true`. The `--allow-external` flag supplies both for one explicit run. Axolotl prints the target and network plan first.

Security tests target controlled fixtures. Engine identification uses observable behavior, not engine folders or local storage.

## Scores and limits

The CLI and browser app share the registry, runner, result schema, and scoring code. Category scores use arithmetic means: `pass` counts as 1, `partial` as 0.5, and `fail`, `boot-fail`, and `dnf` as 0. Scores are published from 0 to 100. Challenges, `unknown`, and `not-applicable` results stay in the raw reports but do not affect the mean. Security is a separate gate.

The optional composite is off by default. Headers exposed to fetch and final response URLs can support identification. The CLI currently supports Chromium only.

See [SECURITY.md](SECURITY.md) for the trust boundaries, privacy behavior, and testing scope.

## Engine identification

Axolotl infers ScramJet, Zeolite, UltraViolet, Dynamo, current STomp, TestCafe Hammerhead, and Girici from tab behavior, URLs, HTTP evidence, and controlled fixture responses. CLI raw HTTP collection uses only the configured forward proxy. Hosted collection uses what the current page can observe.

Identification never uses local storage, engine folders, or the optional declared label as evidence. Reports include candidates, supporting signals, and confidence. Each collected response body is capped at 262144 bytes. Weak or ambiguous evidence stays `unknown`, and a proxy can rewrite hosted evidence. Detectors target current behavior, not pinned releases, so validate them against the latest engines before relying on a match.

## Development

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

## Roadmap

Next work is additional browser and engine adapters, plus pinned axe and Lighthouse automation. TLS collection and raw HTTPS forward-proxy requests remain unimplemented.

## Credits and license

Methodology inspiration comes from [BrowserBench](https://browserbench.org/), [WebKit Speedometer](https://github.com/WebKit/Speedometer), and the [powerMouse benchmark approach](https://github.com/Fracital/powerMouse/blob/509f46c31800e4406c3d6f4b64ea8d51d295f490/bench/README.md). No code, fixtures, text, or assets are copied from those projects.

The UI uses `@m3e/web` 2.16.0. Google Sans Flex is self-hosted under the SIL Open Font License; see the [font license](public/licenses/Google-Sans-Flex-OFL.txt).

Axolotl is available under [AGPL-3.0-only](LICENSE). See `LICENSE` for the full terms.
