import { createServer } from "node:http";
import type { Server } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm"
};

export interface LocalWebServer {
  url: string;
  close(): Promise<void>;
}

export async function serveWebDirectory(root: string, requestedPort = 4173): Promise<LocalWebServer> {
  root = resolve(root); // a trailing slash would make every file look outside the root
  const server: Server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://local.invalid").pathname;
      const relative = pathname.endsWith("/")
        ? `${pathname.replace(/^\/+/, "")}index.html`
        : pathname.replace(/^\/+/, "");
      let file = resolve(root, relative);
      if (file !== root && !file.startsWith(root + sep)) {
        res.writeHead(403); res.end("Forbidden"); return;
      }
      try {
        const content = await readFile(file);
        res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
        res.end(content);
      } catch {
        file = resolve(root, "index.html");
        const content = await readFile(file);
        res.writeHead(200, { "Content-Type": TYPES[".html"], "Cache-Control": "no-store" });
        res.end(content);
      }
    } catch {
      res.writeHead(500); res.end("Local server error");
    }
  });
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, "127.0.0.1", () => resolveListen());
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Web server did not expose a port");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolveClose) => {
      server.closeAllConnections();
      server.close(() => resolveClose());
    })
  };
}
