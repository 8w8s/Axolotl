import { createServer, request as httpRequest } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixtureServers } from "../src/cli/fixtures.js";
import type { FixtureServers } from "../src/cli/fixtures.js";
import { followRedirects, rawRequest } from "../src/cli/http.js";

let fixtures: FixtureServers;

beforeAll(async () => {
  fixtures = await startFixtureServers();
});

afterAll(async () => {
  await fixtures.close();
});

async function startProxy(): Promise<{ url: string; requests: string[]; close: () => Promise<void> }> {
  const requests: string[] = [];
  const server: Server = createServer((req, res) => {
    const rawUrl = req.url ?? "";
    requests.push(rawUrl);
    try {
      const target = new URL(rawUrl);
      const headers = { ...req.headers };
      delete headers.connection;
      delete headers["proxy-connection"];
      const upstream = httpRequest(target, { method: req.method, headers }, (response) => {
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

  it("marks unsupported HTTPS proxy probes instead of going direct", async () => {
    await expect(rawRequest("https://example.com", {
      proxyUrl: "http://127.0.0.1:8080",
      timeoutMs: 100
    })).rejects.toMatchObject({ name: "UnsupportedError" });
  });
});
