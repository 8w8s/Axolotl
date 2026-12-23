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

External targets need both `externalTargets: true` and `externalConsent: true`. The `--allow-external` flag supplies both for one explicit run. Axolotl prints the target and network plan first. It does not log in, solve challenges, or bypass protections.

Security tests target controlled fixtures. Third-party testing needs explicit authorization. CAPTCHA solving, anti-bot bypass, stealth scoring, and covert fingerprinting are out of scope.

## Scores and limits

The CLI and browser app share the registry, runner, result schema, and scoring code. Category scores use arithmetic means: `pass` counts as 1, `partial` as 0.5, and `fail`, `boot-fail`, and `dnf` as 0. Scores are published from 0 to 100. Challenges, `unknown`, and `not-applicable` results stay in the raw reports but do not affect the mean. Security is a separate gate.

The optional composite is off by default. A static browser run cannot observe raw response headers, complete redirect chains, network leak catching, process CPU or memory, or a direct baseline. Those limits are reported instead of simulated. The CLI currently supports Chromium only.

See [SECURITY.md](SECURITY.md) for the trust boundaries, privacy behavior, and authorized testing scope.

## Development

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

## Roadmap

Next work is additional browser and engine adapters, plus pinned axe and Lighthouse automation. TLS, WebRTC, DNS, and IP leak checks need controlled fixtures and explicit consent before they can be added.

## Credits and license

Methodology inspiration comes from [BrowserBench](https://browserbench.org/), [WebKit Speedometer](https://github.com/WebKit/Speedometer), and the [powerMouse benchmark approach](https://github.com/Fracital/powerMouse/blob/509f46c31800e4406c3d6f4b64ea8d51d295f490/bench/README.md). No code, fixtures, text, or assets are copied from those projects.

The UI uses `@m3e/web` 2.16.0. Google Sans Flex is self-hosted under the SIL Open Font License; see the [font license](public/licenses/Google-Sans-Flex-OFL.txt).

Axolotl is available under [AGPL-3.0-only](LICENSE). See `LICENSE` for the full terms.
