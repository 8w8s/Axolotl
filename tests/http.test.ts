import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServers } from "../src/cli/fixtures.js";
import type { FixtureServers } from "../src/cli/fixtures.js";
import { followRedirects, rawRequest } from "../src/cli/http.js";
import { collectHttpIdentification, mergeIdentificationEvidence } from "../src/cli/identification.js";
import { createCliRuntime } from "../src/cli/runtime.js";
import { testConfig } from "./helpers.js";

let fixtures: FixtureServers;

beforeAll(async () => {
  fixtures = await startFixtureServers();
});

afterAll(async () => {
  await fixtures.close();
});

async function startProxy(injectBrowserMarker = false): Promise<{ url: string; requests: string[]; close: () => Promise<void> }> {
  const requests: string[] = [];
  let htmlRequests = 0;
  const server: Server = createServer((req, res) => {
    const rawUrl = req.url ?? "";
    requests.push(rawUrl);
    try {
      const target = new URL(rawUrl);
      const headers = { ...req.headers };
      delete headers.connection;
      delete headers["proxy-connection"];
      const upstream = httpRequest(target, { method: req.method, headers }, (response) => {
        const htmlRequest = target.pathname === "/fixtures/identification.html" ? ++htmlRequests : 0;
        if (injectBrowserMarker && htmlRequest > 1) {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
          response.on("end", () => {
            const body = Buffer.concat(chunks).toString("utf8").replace(
              "</body>",
              '<script src="/scramjet/scramjet.js"></script><script src="/~/sj/scramjet.wasm.js"></script><script src="/controller/controller.inject.js"></script></body>'
            );
            res.writeHead(response.statusCode ?? 502, {
              ...response.headers,
              "content-length": String(Buffer.byteLength(body))
            });
            res.end(body);
          });
          return;
        }
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      });
      upstream.on("error", (error) => {
        res.writeHead(502, { "Content-Type": "text/plain" });
        res.end(error.message);
      });
      req.pipe(upstream);
    } catch (error) {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Proxy did not expose a port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    })
  };
}

describe("raw HTTP and redirects", () => {
  it.each([
    [301, "GET"],
    [302, "GET"],
    [303, "GET"],
    [307, "POST"],
    [308, "POST"]
  ])("preserves method and body semantics for %i", async (status, method) => {
    const body = "fixture-body";
    const result = await followRedirects(`${fixtures.primary}/redirect/method?status=${status}`, {
      method: "POST",
      body,
      headers: { "Content-Type": "text/plain", "Content-Length": String(body.length) },
      timeoutMs: 1000
    });
    const echo = JSON.parse(result.response.body) as { method: string; body: string };
    expect(result.response.status).toBe(200);
    expect(echo.method).toBe(method);
    expect(echo.body).toBe(method === "POST" ? body : "");
  });

  it("uses the configured forward proxy for every redirect hop", async () => {
    const proxy = await startProxy();
    try {
      const result = await followRedirects(`${fixtures.primary}/redirect/relative`, {
        proxyUrl: proxy.url,
        timeoutMs: 1000
      });
      expect(result.response.url).toContain("/fixtures/redirect-destination.html?from=relative");
      expect(proxy.requests).toHaveLength(2);
      expect(proxy.requests.every((url) => url.startsWith("http://"))).toBe(true);
    } finally {
      await proxy.close();
    }
  });

  it("strips credentials and limits the default cross-origin Referer", async () => {
    const proxy = await startProxy();
    try {
      const result = await followRedirects(`${fixtures.primary}/redirect/headers`, {
        proxyUrl: proxy.url,
        headers: {
          Authorization: "Bearer fixture-token",
          Cookie: "fixture_cookie=fixture-value",
          Origin: fixtures.primary
        },
        timeoutMs: 1000
      });
      const echo = JSON.parse(result.response.body) as { headers: Record<string, string> };
      expect(echo.headers.authorization).toBeUndefined();
      expect(echo.headers.cookie).toBeUndefined();
      expect(echo.headers.referer).toBe(`${fixtures.primary}/`);
      expect(echo.headers.origin).toBe(fixtures.primary);
      expect(proxy.requests).toHaveLength(2);
    } finally {
      await proxy.close();
    }
  });

  it("collects identification bodies and headers through the configured proxy", async () => {
    const proxy = await startProxy();
    try {
      const url = `${fixtures.primary}/fixtures/identification.html`;
      const evidence = await collectHttpIdentification(url, "rawHtml", {
        proxyUrl: proxy.url,
        timeoutMs: 1000
      });
      expect(proxy.requests).toEqual([url]);
      expect(evidence.bodies?.rawHtml).toContain("axolotl-html-7f3a9c");
      expect(evidence.headers?.["x-axolotl-fixture"]).toBe("original");
    } finally {
      await proxy.close();
    }
  });

  it("caps raw response buffering at the requested byte limit", async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/plain" });
      response.end("0123456789");
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Server did not expose a port");
      const options = { maxBodyBytes: 4, timeoutMs: 1000 };
      const response = await rawRequest(`http://127.0.0.1:${address.port}/`, options);
      expect(response.body).toBe("0123");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("merges HTTP and tab evidence without dropping body channels", () => {
    const merged = mergeIdentificationEvidence([
      {
        url: "http://proxy.invalid/raw",
        headers: { "X-Test": "one" },
        bodies: { rawHtml: "raw" },
        collectionErrors: ["http"]
      },
      {
        url: "http://proxy.invalid/tab",
        headers: { "X-Test": "two" },
        bodies: { html: "tab" },
        globals: { __ZL: true },
        collectionErrors: ["tab"]
      }
    ]);
    expect(merged.url).toBe("http://proxy.invalid/tab");
    expect(merged.bodies).toEqual({ rawHtml: "raw", html: "tab" });
    expect(merged.headers?.["x-test"]).toEqual(["one", "two"]);
    expect(merged.globals?.__ZL).toBe(true);
    expect(merged.collectionErrors).toEqual(["http", "tab"]);
  });

  it("preserves positive flags when merged sources disagree", () => {
    const merged = mergeIdentificationEvidence([
      {
        globals: { __ZL: true },
        symbols: { dynamo: true },
        properties: { "Number.prototype.$s$j": true }
      },
      {
        globals: { __ZL: false },
        symbols: { dynamo: false },
        properties: { "Number.prototype.$s$j": false }
      }
    ]);
    expect(merged.globals?.__ZL).toBe(true);
    expect(merged.symbols?.dynamo).toBe(true);
    expect(merged.properties?.["Number.prototype.$s$j"]).toBe(true);
  });

  it("identifies a CLI target from proxied fixture evidence", async () => {
    const proxy = await startProxy(true);
    try {
      const runtime = await createCliRuntime(testConfig({
        targets: [{ label: "proxy", proxyUrl: proxy.url }],
        timeoutMs: 5000
      }), fixtures);
      try {
        const metadata = await runtime.metadata();
        expect(metadata.identifications["target-1"]?.engine).toBe("scramjet");
        expect(metadata.identifications["target-1"]?.reason).not.toContain("Some evidence was unavailable");
        for (const file of ["identification.html", "identification.js", "identification.css"]) {
          expect(proxy.requests.filter((url) => url.includes(`/fixtures/${file}`))).toHaveLength(3);
        }
      } finally {
        await runtime.close();
      }
    } finally {
      await proxy.close();
    }
  }, 20000);

  it("marks unsupported HTTPS proxy probes instead of going direct", async () => {
    await expect(rawRequest("https://example.com", {
      proxyUrl: "http://127.0.0.1:8080",
      timeoutMs: 100
    })).rejects.toMatchObject({ name: "UnsupportedError" });
  });
});
