import type { IdentificationEvidence } from "./types.js";

export interface BrowserEvidenceOptions {
  fixtureBase?: string | null;
  timeoutMs?: number;
  bodyLimit: number;
}

export async function collectBrowserEvidence(
  options: BrowserEvidenceOptions
): Promise<IdentificationEvidence> {
  const readBoundedText = async (response: Response, limit: number): Promise<string> => {
    const byteLimit = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
    if (!response.body) return "";
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      let reachedLimit = byteLimit === 0;
      while (!reachedLimit) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const remaining = byteLimit - size;
        const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(chunk);
        size += chunk.byteLength;
        reachedLimit = size >= byteLimit;
      }
      if (reachedLimit) await reader.cancel();
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  };
  const globals: Record<string, boolean> = {};
  const symbols: Record<string, boolean> = {};
  const properties: Record<string, boolean> = {};
  const headers: Record<string, string | string[]> = {};
  const bodies: Record<string, string> = {};
  const redirectUrls: string[] = [];
  const collectionErrors: string[] = [];
  const urls = new Set<string>();
  const attributes = new Set<string>();
  const classNames = new Set<string>();
  const readProperty = (target: object, key: string | symbol): boolean => {
    try {
      const value: unknown = Reflect.get(target, key);
      return value !== undefined && value !== null;
    } catch {
      return false;
    }
  };
  const addHeader = (name: string, value: string): void => {
    const key = name.toLowerCase();
    const existing = headers[key];
    if (existing === undefined) headers[key] = value;
    else headers[key] = [...(Array.isArray(existing) ? existing : [existing]), value];
  };
  const globalNames = [
    "$scramjet", "$scramjetController", "$scramjet$wrap", "$scramjet$prop", "$scramjet$call", "$scramjet$rewrite",
    "__ZL", "__zl", "__zlVO", "__zlSwCtl", "__zlAnc", "__zlRG", "__zlEvalShim", "__zlNativePM", "__zlPerfStack", "__zlSCTShim",
    "__uv", "__uv$", "__uv$config", "__uv$cookies", "__uvHook", "Ultraviolet", "UVClient",
    "$dy$loc$", "$dy$top", "$dy$eval", "$dy$e", "$dy$m", "$dy$i", "$dy$k", "$dy$n", "$dy$jsr",
    "$s$j", "$s$L", "$s$N", "$P$s", "stompError", "%hammerhead%", "__g$"
  ];
  for (const name of globalNames) globals[name] = readProperty(globalThis, name);
  for (const name of ["scramjet client global", "scramjet raw frames", "__zlLocation", "dynamo"]) {
    const key = Symbol.for(name);
    symbols[name] = readProperty(globalThis, key) || readProperty(Object.prototype, key);
  }
  const propertyChecks: Array<[string, object, string]> = [
    ["Number.prototype.$s$j", Number.prototype, "$s$j"],
    ["Number.prototype.$s$L", Number.prototype, "$s$L"],
    ["Number.prototype.$s$N", Number.prototype, "$s$N"]
  ];
  for (const name of ["$dy$loc$", "$dy$top", "$dy$eval", "$dy$e", "$dy$m", "$dy$i", "$dy$k", "$dy$n", "$dy$jsr"]) {
    propertyChecks.push([`Object.prototype.${name}`, Object.prototype, name]);
  }
  for (const [name, target, key] of propertyChecks) properties[name] = readProperty(target, key);
  for (const functionName of ["fetch", "eval", "open"]) {
    let target: unknown;
    try {
      target = Reflect.get(globalThis, functionName);
    } catch {
      continue;
    }
    if (typeof target !== "function" && (typeof target !== "object" || target === null)) continue;
    for (const marker of ["__uv$string", "__uv$function"]) {
      properties[`${functionName}.${marker}`] = readProperty(target, marker);
    }
  }
  try {
    const helpers: unknown = Reflect.get(globalThis, "__g$");
    if (typeof helpers === "function" || (typeof helpers === "object" && helpers !== null)) {
      for (const method of ["J", "L", "N", "S", "A", "D", "E", "ev", "I", "H", "M", "P", "W", "V", "K"]) {
        properties[`__g$.${method}`] = readProperty(helpers, method);
      }
    }
  } catch {
    collectionErrors.push("Direct helper checks were unavailable");
  }
  try {
    for (const entry of performance.getEntriesByType("resource")) urls.add(entry.name);
  } catch {
    collectionErrors.push("Resource timing was unavailable");
  }
  const elements = Array.from(document.querySelectorAll("*")).slice(0, 500);
  for (const element of elements) {
    for (const attribute of Array.from(element.attributes)) attributes.add(attribute.name);
    for (const name of Array.from(element.classList)) classNames.add(name);
    if (element instanceof HTMLScriptElement && element.src) urls.add(element.src);
  }
  const fixtureBase = options.fixtureBase === undefined ? document.baseURI : options.fixtureBase;
  if (fixtureBase !== null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, options.timeoutMs ?? 10000));
    try {
      const base = new URL(fixtureBase, document.baseURI);
      const files = {
        html: "identification.html",
        javascript: "identification.js",
        stylesheet: "identification.css"
      };
      for (const [key, file] of Object.entries(files)) {
        if (controller.signal.aborted) {
          collectionErrors.push("The identification fixture deadline was exceeded");
          break;
        }
        try {
          const response = await fetch(new URL(`fixtures/${file}`, base).href, {
            cache: "no-store",
            signal: controller.signal
          });
          if (!response.ok) throw new Error(`Identification fixture returned HTTP ${response.status}`);
          bodies[key] = await readBoundedText(response, options.bodyLimit);
          if (response.url) urls.add(response.url);
          if (response.redirected) redirectUrls.push(response.url);
          response.headers.forEach((value, name) => addHeader(name, value));
        } catch {
          collectionErrors.push(`Could not fetch the ${key} identification fixture`);
        }
      }
    } catch {
      collectionErrors.push("The identification fixture base URL was invalid");
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    url: location.href,
    resourceUrls: [...urls].slice(0, 300),
    redirectUrls,
    headers,
    bodies,
    globals,
    symbols,
    properties,
    attributes: [...attributes].slice(0, 500),
    classNames: [...classNames].slice(0, 500),
    collectionErrors
  };
}
