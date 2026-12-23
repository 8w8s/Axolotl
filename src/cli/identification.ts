import { IDENTIFICATION_BODY_LIMIT } from "../core/identification/types.js";
import type { IdentificationEvidence } from "../core/identification/index.js";
import { followRedirects } from "./http.js";
import type { RawRequestOptions } from "./http.js";

export type HttpIdentificationOptions = Omit<RawRequestOptions, "maxBodyBytes"> & {
  proxyUrl: string;
  maxRedirects?: number;
};

type Headers = NonNullable<IdentificationEvidence["headers"]>;

function addHeaders(target: Headers, source: Headers): void {
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined) continue;
    const key = name.toLowerCase();
    const existing = target[key];
    if (existing === undefined) target[key] = value;
    else target[key] = [
      ...(Array.isArray(existing) ? existing : [existing]),
      ...(Array.isArray(value) ? value : [value])
    ];
  }
}

export async function collectHttpIdentification(
  url: string,
  bodyKey: string,
  options: HttpIdentificationOptions
): Promise<IdentificationEvidence> {
  const result = await followRedirects(url, { ...options, maxBodyBytes: IDENTIFICATION_BODY_LIMIT });
  const headers: Headers = {};
  for (const hop of result.chain) addHeaders(headers, hop.headers);
  return {
    url: result.response.url,
    resourceUrls: result.chain.map((hop) => hop.url),
    redirectUrls: result.chain.slice(0, -1).map((hop) => hop.url),
    headers,
    bodies: { [bodyKey]: result.response.body },
    collectionErrors: result.status === "dnf" && result.reason ? [result.reason] : []
  };
}

function mergeFlags(target: Record<string, boolean>, source: Record<string, boolean> | undefined): void {
  for (const [name, value] of Object.entries(source ?? {})) {
    target[name] = target[name] === true || value;
  }
}

export function mergeIdentificationEvidence(
  sources: IdentificationEvidence[]
): IdentificationEvidence {
  let url: string | undefined;
  let tls: IdentificationEvidence["tls"];
  const resourceUrls: string[] = [];
  const redirectUrls: string[] = [];
  const headers: Headers = {};
  const bodies: Record<string, string> = {};
  const globals: Record<string, boolean> = {};
  const symbols: Record<string, boolean> = {};
  const properties: Record<string, boolean> = {};
  const attributes: string[] = [];
  const classNames: string[] = [];
  const collectionErrors: string[] = [];
  for (const source of sources) {
    if (source.url) url = source.url;
    resourceUrls.push(...(source.resourceUrls ?? []));
    redirectUrls.push(...(source.redirectUrls ?? []));
    addHeaders(headers, source.headers ?? {});
    Object.assign(bodies, source.bodies);
    mergeFlags(globals, source.globals);
    mergeFlags(symbols, source.symbols);
    mergeFlags(properties, source.properties);
    attributes.push(...(source.attributes ?? []));
    classNames.push(...(source.classNames ?? []));
    collectionErrors.push(...(source.collectionErrors ?? []));
    if (source.tls) tls = { ...tls, ...source.tls };
  }
  return {
    url,
    resourceUrls: [...new Set(resourceUrls)].slice(0, 300),
    redirectUrls: [...new Set(redirectUrls)].slice(0, 300),
    headers,
    bodies,
    globals,
    symbols,
    properties,
    attributes: [...new Set(attributes)].slice(0, 500),
    classNames: [...new Set(classNames)].slice(0, 500),
    tls,
    collectionErrors
  };
}
