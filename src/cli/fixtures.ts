import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Duplex } from "node:stream";

const FIXTURE_ROOT = fileURLToPath(new URL("../../public/fixtures", import.meta.url));
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm"
};

export interface FixtureServers {
  primary: string;
  secondary: string;
  leakCatcher: string;
  origins: Record<string, string>;
  leakEvents(): Array<Record<string, unknown>>;
  close(): Promise<void>;
}

function listen(server: Server): Promise<string> {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Fixture server did not expose a TCP port"));
        return;
      }
      resolveListen(`http://127.0.0.1:${address.port}`);
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose) => {
    server.closeAllConnections();
    server.close(() => resolveClose());
  });
}

function header(res: ServerResponse, name: string, value: string): void {
  res.setHeader(name, value);
}

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "X-Axolotl-Fixture": "original", ...headers });
  res.end(body);
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024 * 1024) throw new Error("Fixture request body is too large");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  const allowed = typeof origin === "string" && /^https?:\/\/(127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin);
  return allowed ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  } : {};
}

function websocketAccept(key: string): string {
  return createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
}

function serverFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  if (length < 126) return Buffer.concat([Buffer.from([0x80 | opcode, length]), payload]);
  const extended = Buffer.alloc(4);
  extended[0] = 0x80 | opcode;
  extended[1] = 126;
  extended.writeUInt16BE(length, 2);
  return Buffer.concat([extended, payload]);
}

function handleWebSocket(req: IncomingMessage, socket: Duplex, head: Buffer): void {
  const pathname = new URL(req.url ?? "/", "http://fixture.local").pathname;
  const key = req.headers["sec-websocket-key"];
  if (pathname !== "/websocket" || typeof key !== "string") {
    socket.destroy();
    return;
  }
  socket.write([
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${websocketAccept(key)}`,
    "", ""
  ].join("\r\n"));
  let pending = head;
  socket.on("data", (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 2) {
      const first = pending[0] ?? 0;
      const second = pending[1] ?? 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        socket.destroy();
        return;
      }
      const maskOffset = offset;
      if (masked) offset += 4;
      if (pending.length < offset + length) return;
      const mask = masked ? pending.subarray(maskOffset, maskOffset + 4) : undefined;
      const payload = Buffer.from(pending.subarray(offset, offset + length));
      pending = pending.subarray(offset + length);
      if (mask) {
        for (let index = 0; index < payload.length; index += 1) payload[index] = (payload[index] ?? 0) ^ (mask[index % 4] ?? 0);
      }
      if (opcode === 0x8) {
        socket.write(serverFrame(0x8, Buffer.alloc(0)));
        socket.end();
        return;
      }
      if (opcode === 0x9) socket.write(serverFrame(0xA, payload));
      if (opcode === 0x1 || opcode === 0x2) socket.write(serverFrame(opcode, payload));
    }
  });
}

async function serveStatic(pathname: string, res: ServerResponse): Promise<boolean> {
  if (pathname === "/" || pathname === "/fixtures" || pathname === "/fixtures/") {
    const file = pathname === "/" ? "index.html" : "index.html";
    const content = await readFile(resolve(FIXTURE_ROOT, file));
    res.writeHead(200, { "Content-Type": CONTENT_TYPES[".html"], "X-Axolotl-Fixture": "original" });
    res.end(content);
    return true;
  }
  if (!pathname.startsWith("/fixtures/")) return false;
  const relative = pathname.slice("/fixtures/".length);
  const file = resolve(FIXTURE_ROOT, relative);
  if (file !== FIXTURE_ROOT && !file.startsWith(FIXTURE_ROOT + sep)) {
    send(res, 403, "Forbidden");
    return true;
  }
  try {
    const content = await readFile(file);
    const headers: Record<string, string> = {
      "Content-Type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
      "X-Axolotl-Fixture": "original"
    };
    if (file.endsWith("sw.js")) headers["Service-Worker-Allowed"] = "/fixtures/";
    res.writeHead(200, headers);
    res.end(content);
  } catch {
    send(res, 404, "Fixture not found");
  }
  return true;
}

export async function startFixtureServers(): Promise<FixtureServers> {
  const origins: Record<string, string> = {};
  const leaks: Array<Record<string, unknown>> = [];
  const retryCounts = new Map<string, number>();
  const primaryServer = createServer(async (req, res) => {
    try {
      await handleFixtureRequest(req, res, "primary", origins, retryCounts);
    } catch (error) {
      if (!res.headersSent) send(res, 500, "Fixture error");
      else res.end();
      void error;
    }
  });
  const secondaryServer = createServer(async (req, res) => {
    try {
      await handleFixtureRequest(req, res, "secondary", origins, retryCounts);
    } catch {
      if (!res.headersSent) send(res, 500, "Fixture error");
      else res.end();
    }
  });
  const leakServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://leak.local");
    if (url.pathname === "/events") {
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(leaks));
      return;
    }
    leaks.push({ method: req.method, path: url.pathname + url.search, headers: req.headers, at: new Date().toISOString() });
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" });
    res.end();
  });
  primaryServer.on("upgrade", handleWebSocket);
  secondaryServer.on("upgrade", handleWebSocket);
  origins.primary = await listen(primaryServer);
  origins.secondary = await listen(secondaryServer);
  origins.leak = await listen(leakServer);
  return {
    primary: origins.primary,
    secondary: origins.secondary,
    leakCatcher: origins.leak,
    origins,
    leakEvents: () => leaks.map((event) => ({ ...event })),
    close: async () => {
      await Promise.all([closeServer(primaryServer), closeServer(secondaryServer), closeServer(leakServer)]);
    }
  };
}

async function handleFixtureRequest(
  req: IncomingMessage,
  res: ServerResponse,
  role: "primary" | "secondary",
  origins: Record<string, string>,
  retryCounts: Map<string, number>
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://fixture.local");
  const path = url.pathname;
  if (req.method === "OPTIONS" && path === "/cors") {
    res.writeHead(204, corsHeaders(req));
    res.end();
    return;
  }
  if (path === "/echo") {
    const body = await bodyOf(req);
    res.writeHead(200, { "Content-Type": "application/json", "X-Axolotl-Fixture": "original" });
    res.end(JSON.stringify({ method: req.method, url: req.url, headers: req.headers, body }));
    return;
  }
  if (path === "/cache") {
    send(res, 200, role === "primary" ? "cache-one" : "cache-two", { "Cache-Control": "public, max-age=60", "Access-Control-Allow-Origin": "*" });
    return;
  }
  if (path === "/cors") {
    send(res, 200, "cors-ok", { ...corsHeaders(req), "Cache-Control": "no-store" });
    return;
  }
  if (path === "/upload" && req.method === "POST") {
    const body = await bodyOf(req);
    send(res, 200, String(Buffer.byteLength(body)));
    return;
  }
  if (path === "/cookie/set") {
    const value = (url.searchParams.get("v") ?? "").replace(/[^a-z0-9-]/gi, "");
    res.writeHead(204, { "Set-Cookie": [`axo_plain=${value}; Path=/; SameSite=Lax`, `axo_hidden=${value}; Path=/; SameSite=Lax; HttpOnly`], "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (path === "/sse") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.write("data: axolotl-1\n\n");
    // Stays open: a proxy that waits for the end before forwarding delivers nothing in time.
    const end = setTimeout(() => res.end(), 10000);
    res.on("close", () => clearTimeout(end));
    return;
  }
  if (path === "/download") {
    send(res, 200, "axolotl-download", { "Content-Disposition": "attachment; filename=\"axolotl-fixture.txt\"" });
    return;
  }
  if (path === "/stream") {
    res.writeHead(200, { "Content-Type": "text/plain", "X-Axolotl-Fixture": "original" });
    res.write("axolotl");
    setTimeout(() => res.end("-stream"), 20);
    return;
  }
  if (path === "/range") {
    const content = "axolotl-range";
    const range = req.headers.range;
    if (range === "bytes=0-3") {
      send(res, 206, content.slice(0, 4), { "Content-Range": `bytes 0-3/${content.length}`, "Content-Length": "4" });
    } else {
      send(res, 200, content, { "Content-Length": String(content.length) });
    }
    return;
  }
  const statusMatch = path.match(/^\/redirect\/status\/(301|302|303|307|308)$/);
  if (statusMatch) {
    const status = Number(statusMatch[1]);
    res.writeHead(status, { Location: `/echo?via=${status}`, "X-Axolotl-Fixture": "original" });
    res.end();
    return;
  }
  if (path === "/redirect/relative") {
    res.writeHead(302, { Location: "../fixtures/redirect-destination.html?from=relative" });
    res.end();
    return;
  }
  if (path === "/redirect/cross") {
    res.writeHead(302, { Location: `${origins.secondary}/fixtures/redirect-destination.html?from=cross` });
    res.end();
    return;
  }
  if (path === "/redirect/loop") {
    const hop = Number(url.searchParams.get("hop") ?? "0");
    if (hop >= 100) {
      send(res, 200, "loop-end");
      return;
    }
    res.writeHead(302, { Location: `/redirect/loop?hop=${hop + 1}` });
    res.end();
    return;
  }
  if (path === "/redirect/method") {
    const status = Number(url.searchParams.get("status") ?? "302");
    res.writeHead(status, { Location: "/echo?method-redirect=1" });
    res.end();
    return;
  }
  if (path === "/redirect/fragment") {
    res.writeHead(302, { Location: "/fixtures/redirect-destination.html?from=fragment#section" });
    res.end();
    return;
  }
  if (path === "/redirect/headers") {
    res.writeHead(302, { Location: `${origins.secondary}/echo?credential-redirect=1` });
    res.end();
    return;
  }
  if (path === "/headers" || path === "/headers/frame") {
    send(res, 200, "headers-ok", {
      "Content-Security-Policy": path === "/headers/frame" ? "frame-ancestors 'self'" : "default-src 'self'; frame-ancestors 'self'",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "X-Content-Type-Options": "nosniff"
    });
    return;
  }
  if (path === "/headers/xfo") {
    send(res, 200, "frame-policy-ok", { "X-Frame-Options": "DENY", "Content-Security-Policy": "frame-ancestors 'none'" });
    return;
  }
  if (path === "/slow") {
    const delay = Math.min(Number(url.searchParams.get("delay") ?? "500"), 2000);
    setTimeout(() => send(res, 200, "slow-ok"), delay);
    return;
  }
  if (path === "/partial") {
    // close, or a proxy that reuses upstream connections waits for the missing bytes forever
    res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": "100", Connection: "close" });
    res.write("partial");
    res.end();
    return;
  }
  if (path === "/retry") {
    const key = url.searchParams.get("key") ?? "default";
    const count = (retryCounts.get(key) ?? 0) + 1;
    retryCounts.set(key, count);
    if (count === 1) send(res, 503, "retry-first");
    else send(res, 200, "retry-ok");
    return;
  }
  if (path === "/challenge") {
    send(res, 403, "controlled-challenge", { "X-Axolotl-Challenge": "controlled" });
    return;
  }
  if (path === "/dnf") {
    req.socket.destroy();
    return;
  }
  if (await serveStatic(path, res)) return;
  send(res, 404, "Unknown fixture route");
}
