/**
 * Outbound network access for QuickJS plugins.
 *
 * Plugins are installed by an administrator and treated as trusted code, so
 * there is no host allowlist, no port restriction and no header filtering.
 * The only guard rails are the ones that keep the Worker itself alive: a valid
 * http(s) URL, a timeout, a body/response size cap and a request budget.
 */

export const NETWORK_LIMITS = {
  /** Requests per single plugin execution (hook or filter). */
  maxRequests: 20,
  /** Wall-clock budget for one outbound request, redirects included. */
  timeoutMs: 30_000,
  maxRequestBodyBytes: 1024 * 1024,
  maxResponseBytes: 5 * 1024 * 1024,
  /** `json` is only parsed below this size; larger payloads stay text-only. */
  maxJsonBytes: 1024 * 1024,
  maxRedirects: 5,
  maxHeaderCount: 50,
  maxHeaderValueLength: 2048,
} as const;

/** Headers the Fetch API owns; passing them through would throw or be ignored. */
const RESERVED_HEADERS = new Set(["host", "content-length", "connection", "transfer-encoding"]);

/** Fallback UA so an API that requires one never sees an empty header. */
export const DEFAULT_USER_AGENT = "EdgePress-Plugin/1.0 (+https://github.com/polaris-blog/EdgePress)";

export interface NetworkCall {
  url: string;
  method?: string;
  body?: string;
  headers?: Record<string, string>;
}

export interface NetworkResponse {
  url: string;
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  text: string;
  json: unknown;
  truncated: boolean;
}

export type NetworkLogger = (level: "info" | "warn" | "error", message: string) => void;

export interface NetworkGatewayOptions {
  pluginId: string;
  fetchImpl?: typeof fetch;
  logger?: NetworkLogger;
  limits?: Partial<typeof NETWORK_LIMITS>;
}

export interface NetworkGateway {
  request(call: NetworkCall): Promise<NetworkResponse>;
}

/** Plugins must declare a `net:` permission to receive `ctx.fetch`. */
export function hasNetworkPermission(permissions: string[] | undefined): boolean {
  return (permissions ?? []).some((permission) => typeof permission === "string" && /^\s*net:/i.test(permission));
}

/** Static hint used to reject `ctx.fetch` calls from plugins without the permission. */
export function sourceUsesFetch(source: string): boolean {
  return /\bctx\s*\.\s*fetch\s*\(/.test(source);
}

export function parseFetchUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`无效的 URL：${String(rawUrl).slice(0, 120)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("插件只能访问 http/https 地址。");
  }
  return url;
}

export function normalizeMethod(input: unknown): string {
  const method = typeof input === "string" && input.trim() ? input.trim().toUpperCase() : "GET";
  if (method.length > 16 || !/^[A-Z][A-Z0-9-]*$/.test(method)) {
    throw new Error(`不支持的请求方法：${method.slice(0, 16)}`);
  }
  return method;
}

export function normalizeBody(input: unknown): string | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  const text = typeof input === "string" ? input : JSON.stringify(input);
  if (text === undefined) return undefined;
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > NETWORK_LIMITS.maxRequestBodyBytes) {
    throw new Error(`请求体超过 ${NETWORK_LIMITS.maxRequestBodyBytes / 1024 / 1024}MB 限制。`);
  }
  return text;
}

export function normalizeHeaders(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return {};
  const headers: Record<string, string> = {};
  let count = 0;
  for (const [name, value] of Object.entries(input as Record<string, unknown>)) {
    if (count >= NETWORK_LIMITS.maxHeaderCount) break;
    const key = name.trim().toLowerCase();
    if (!key || key.length > 64) continue;
    if (RESERVED_HEADERS.has(key)) continue;
    if (!/^[a-z0-9!#$%&'*+.^_`|~-]+$/.test(key)) continue;
    const text = typeof value === "string" ? value : String(value ?? "");
    headers[key] = text.slice(0, NETWORK_LIMITS.maxHeaderValueLength);
    count += 1;
  }
  return headers;
}

export async function readCapped(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const body = response.body;
  if (!body) {
    const text = await response.text();
    return text.length > maxBytes ? { text: text.slice(0, maxBytes), truncated: true } : { text, truncated: false };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  let truncated = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!chunk.value) continue;
      const remaining = maxBytes - received;
      if (chunk.value.byteLength >= remaining) {
        text += decoder.decode(chunk.value.subarray(0, Math.max(0, remaining)), { stream: true });
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      received += chunk.value.byteLength;
      text += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  text += decoder.decode();
  return { text, truncated };
}

export function createNetworkGateway(options: NetworkGatewayOptions): NetworkGateway {
  const limits = { ...NETWORK_LIMITS, ...options.limits };
  const fetchImpl = options.fetchImpl ?? fetch;
  const inflight = new Map<string, Promise<NetworkResponse>>();
  let used = 0;

  const logger = options.logger;
  const audit = (level: "info" | "warn" | "error", message: string): void => {
    try {
      logger?.(level, `[${options.pluginId}] net ${message}`);
    } catch {
      // Logging must never break the plugin run.
    }
  };

  const perform = async (
    method: string,
    start: URL,
    body: string | undefined,
    headers: Record<string, string>,
  ): Promise<NetworkResponse> => {
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
    let current = start;
    try {
      for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
        const requestHeaders = { ...headers };
        // Some APIs (GitHub especially) reject requests without a User-Agent.
        // Plugins usually set their own; this is only a safety net.
        if (!requestHeaders["user-agent"]) requestHeaders["user-agent"] = DEFAULT_USER_AGENT;
        if (body !== undefined && !requestHeaders["content-type"]) {
          requestHeaders["content-type"] = "application/json";
        }
        const response = await fetchImpl(current.toString(), {
          method,
          headers: requestHeaders,
          body: method === "GET" || method === "HEAD" ? undefined : body,
          redirect: "manual",
          signal: controller.signal,
        });
        const location = response.headers.get("location");
        if (response.status >= 300 && response.status < 400 && location) {
          if (hop === limits.maxRedirects) throw new Error("重定向次数超出限制。");
          current = parseFetchUrl(new URL(location, current).toString());
          continue;
        }
        const { text, truncated } = await readCapped(response, limits.maxResponseBytes);
        const contentType = response.headers.get("content-type") ?? "";
        const responseHeaders: Record<string, string> = {};
        let headerCount = 0;
        response.headers.forEach((value, key) => {
          if (headerCount >= limits.maxHeaderCount) return;
          responseHeaders[key] = value.slice(0, limits.maxHeaderValueLength);
          headerCount += 1;
        });
        let json: unknown = null;
        if (!truncated && text.length <= limits.maxJsonBytes && /json/i.test(contentType)) {
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
        }
        audit("info", `${method} ${sanitizeTarget(current)} → ${response.status} ${Date.now() - startedAt}ms ${text.length}B`);
        return {
          url: current.toString(),
          status: response.status,
          ok: response.ok,
          headers: responseHeaders,
          text,
          json,
          truncated,
        };
      }
      throw new Error("重定向次数超出限制。");
    } catch (error) {
      if (controller.signal.aborted) {
        audit("warn", `${method} ${sanitizeTarget(current)} 超时（${limits.timeoutMs}ms）`);
        throw new Error(`网络请求超时（${limits.timeoutMs}ms）。`);
      }
      audit("warn", `${method} ${sanitizeTarget(current)} 失败：${error instanceof Error ? error.message.slice(0, 160) : String(error)}`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  const request = async (call: NetworkCall): Promise<NetworkResponse> => {
    const method = normalizeMethod(call.method);
    const body = normalizeBody(call.body);
    const headers = normalizeHeaders(call.headers);
    const target = parseFetchUrl(call.url);

    // A hook that fetches the same URL in a loop should not burn its whole
    // request budget: identical in-flight calls share one response.
    const key = `${method} ${target.toString()} ${JSON.stringify(headers)} ${body ?? ""}`;
    const shared = inflight.get(key);
    if (shared) return shared;

    if (used >= limits.maxRequests) {
      throw new Error(`单次执行最多发起 ${limits.maxRequests} 个网络请求。`);
    }
    used += 1;
    const task = perform(method, target, body, headers).catch((error) => {
      inflight.delete(key);
      throw error;
    });
    inflight.set(key, task);
    return task;
  };

  return { request };
}

/** Drops the query string: it often carries tokens that must not land in logs. */
function sanitizeTarget(url: URL): string {
  const path = url.pathname.length > 80 ? `${url.pathname.slice(0, 77)}…` : url.pathname;
  return `${url.host}${path}`;
}
