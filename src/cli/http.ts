import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { IncomingHttpHeaders } from "node:http";

export interface RawResponse {
  url: string;
  status: number;
  headers: IncomingHttpHeaders;
  rawHeaders: string[];
  body: string;
}

export interface RawRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  maxBodyBytes?: number;
  timeoutMs?: number;
  proxyUrl?: string;
}

export interface RedirectHop {
  url: string;
  status: number;
  location?: string;
  headers: IncomingHttpHeaders;
}

export interface RedirectResult {
  response: RawResponse;
  chain: RedirectHop[];
  status: "pass" | "fail" | "dnf";
  reason?: string;
}

export function rawRequest(url: string, options: RawRequestOptions = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const proxy = options.proxyUrl ? new URL(options.proxyUrl) : undefined;
    if (proxy && target.protocol === "https:") {
      const error = new Error("HTTPS raw requests through a forward proxy are not implemented");
      error.name = "UnsupportedError";
      reject(error);
      return;
    }
    if (proxy && proxy.protocol !== "http:") {
      const error = new Error("Raw proxy requests require an HTTP forward proxy URL");
      error.name = "UnsupportedError";
      reject(error);
      return;
    }
    const proxied = Boolean(proxy);
    const requestTarget = proxy ?? target;
    const transport = requestTarget.protocol === "https:" ? httpsRequest : httpRequest;
    const headers = { ...(options.headers ?? {}) };
    if (proxied && !Object.keys(headers).some((key) => key.toLowerCase() === "host")) {
      headers.Host = target.host;
    }
    if (proxy && (proxy.username || proxy.password)) {
      const username = decodeURIComponent(proxy.username);
      const password = decodeURIComponent(proxy.password);
      headers["Proxy-Authorization"] = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
    }
    const bodyLimit = options.maxBodyBytes === undefined || !Number.isFinite(options.maxBodyBytes)
      ? undefined
      : Math.max(0, Math.floor(options.maxBodyBytes));
    const request = transport(requestTarget, {
      method: options.method ?? "GET",
      headers,
      path: proxied ? target.href : `${target.pathname}${target.search}`,
      agent: false
    }, (response) => {
      const chunks: Buffer[] = [];
      let bodySize = 0;
      response.on("data", (chunk: Buffer) => {
        if (bodyLimit === undefined) {
          chunks.push(Buffer.from(chunk));
          return;
        }
        const remaining = bodyLimit - bodySize;
        if (remaining <= 0) return;
        const retained = chunk.subarray(0, remaining);
        chunks.push(Buffer.from(retained));
        bodySize += retained.length;
      });
      response.on("end", () => {
        resolve({
          url: target.href,
          status: response.statusCode ?? 0,
          headers: response.headers,
          rawHeaders: response.rawHeaders,
          body: Buffer.concat(chunks).toString("utf8")
        });
      });
      response.on("error", reject);
    });
    request.setTimeout(options.timeoutMs ?? 15000, () => {
      const error = new Error(`Request exceeded ${options.timeoutMs ?? 15000} ms`);
      error.name = "TimeoutError";
      request.destroy(error);
    });
    request.on("error", reject);
    if (options.body) request.write(options.body);
    request.end();
  });
}

function redirectStatus(status: number): boolean {
  return [301, 302, 303, 307, 308].includes(status);
}

function locationHeader(headers: IncomingHttpHeaders): string | undefined {
  const value = headers.location;
  return Array.isArray(value) ? value[0] : value;
}

function nextMethod(status: number, method: string): string {
  if (status === 303 && method !== "HEAD") return "GET";
  if ((status === 301 || status === 302) && method === "POST") return "GET";
  return method;
}

function nextHeaders(
  current: URL,
  next: URL,
  headers: Record<string, string>,
  method: string,
  status: number
): Record<string, string> {
  const output = { ...headers };
  const crossOrigin = current.origin !== next.origin;
  if (crossOrigin) {
    for (const key of Object.keys(output)) {
      if (["authorization", "proxy-authorization", "cookie", "host"].includes(key.toLowerCase())) delete output[key];
    }
  }
  const becomesGet = (status === 303 && method !== "HEAD") ||
    ((status === 301 || status === 302) && method === "POST");
  if (becomesGet) {
    for (const key of Object.keys(output)) {
      if (["content-length", "content-type", "transfer-encoding"].includes(key.toLowerCase())) delete output[key];
    }
  }
  if (next.protocol === "http:" && current.protocol === "https:") {
    for (const key of Object.keys(output)) {
      if (key.toLowerCase() === "referer") delete output[key];
    }
  }
  return output;
}

export async function followRedirects(
  initialUrl: string,
  options: RawRequestOptions & { maxRedirects?: number } = {}
): Promise<RedirectResult> {
  let current = new URL(initialUrl);
  let method = options.method ?? "GET";
  let body = options.body;
  let headers = { ...(options.headers ?? {}) };
  const chain: RedirectHop[] = [];
  const maxRedirects = options.maxRedirects ?? 10;
  for (let hop = 0; ; hop += 1) {
    const response = await rawRequest(current.href, { ...options, method, headers, body });
    const location = locationHeader(response.headers);
    chain.push({ url: current.href, status: response.status, location, headers: response.headers });
    if (!redirectStatus(response.status) || !location) {
      return { response, chain, status: response.status >= 400 ? "fail" : "pass" };
    }
    if (hop >= maxRedirects) {
      return { response, chain, status: "dnf", reason: `Stopped after ${maxRedirects} redirect hops` };
    }
    const next = new URL(location, current);
    if (!location.includes("#") && current.hash) next.hash = current.hash;
    const previousMethod = method;
    method = nextMethod(response.status, method);
    headers = nextHeaders(current, next, headers, previousMethod, response.status);
    if (method === "GET" || method === "HEAD") body = undefined;
    if (!Object.keys(headers).some((key) => key.toLowerCase() === "referer") && current.protocol === next.protocol) {
      headers.referer = current.origin === next.origin
        ? current.href.replace(/#.*$/, "")
        : `${current.origin}/`;
    }
    current = next;
  }
}
