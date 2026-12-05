import { describe, expect, it } from "vitest";
import {
  createNetworkGateway,
  DEFAULT_USER_AGENT,
  NETWORK_LIMITS,
  normalizeBody,
  normalizeHeaders,
  normalizeMethod,
  parseFetchUrl,
  hasNetworkPermission,
  sourceUsesFetch,
  type NetworkGatewayOptions,
} from "../src/worker/plugins/network";

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function gateway(options: Partial<NetworkGatewayOptions> = {}) {
  return createNetworkGateway({ pluginId: "demo", ...options });
}

describe("network permission", () => {
  it("requires a net: permission", () => {
    expect(hasNetworkPermission(["net:api.example.com"])).toBe(true);
    expect(hasNetworkPermission(["net:*"])).toBe(true);
    expect(hasNetworkPermission(["posts.read"])).toBe(false);
    expect(hasNetworkPermission(undefined)).toBe(false);
  });

  it("detects ctx.fetch usage in source", () => {
    expect(sourceUsesFetch('plugin({ hooks: { "post.published": (ctx) => ctx.fetch("https://x") } })')).toBe(true);
    expect(sourceUsesFetch('plugin({ hooks: { "post.published": (ctx) => ctx.log("hi") } })')).toBe(false);
  });
});

describe("parseFetchUrl", () => {
  it("accepts any http/https host, port and private address", () => {
    expect(parseFetchUrl("https://api.example.com/x").host).toBe("api.example.com");
    expect(parseFetchUrl("http://127.0.0.1:9000/x").port).toBe("9000");
    expect(parseFetchUrl("https://169.254.169.254/latest/meta-data").hostname).toBe("169.254.169.254");
    expect(parseFetchUrl("https://user:pass@example.com/x").username).toBe("user");
  });

  it("rejects non-http protocols and malformed URLs", () => {
    expect(() => parseFetchUrl("file:///etc/passwd")).toThrow(/http\/https/);
    expect(() => parseFetchUrl("ftp://example.com")).toThrow(/http\/https/);
    expect(() => parseFetchUrl("not a url")).toThrow(/无效的 URL/);
  });
});

describe("request normalization", () => {
  it("keeps arbitrary methods", () => {
    expect(normalizeMethod("post")).toBe("POST");
    expect(normalizeMethod("PURGE")).toBe("PURGE");
    expect(normalizeMethod(undefined)).toBe("GET");
    expect(() => normalizeMethod("BAD METHOD")).toThrow(/不支持的请求方法/);
  });

  it("serialises bodies and enforces the size cap", () => {
    expect(normalizeBody("a")).toBe("a");
    expect(normalizeBody({ a: 1 })).toBe('{"a":1}');
    expect(normalizeBody(undefined)).toBeUndefined();
    expect(() => normalizeBody("x".repeat(NETWORK_LIMITS.maxRequestBodyBytes + 1))).toThrow(/请求体/);
  });

  it("passes plugin headers through but drops fetch-owned ones", () => {
    expect(normalizeHeaders({ "X-Token": "abc", authorization: "Bearer t", host: "evil" })).toEqual({
      "x-token": "abc",
      authorization: "Bearer t",
    });
  });
});

describe("createNetworkGateway", () => {
  it("fetches any host without an allowlist", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ ok: true });
    }) as unknown as typeof fetch;

    const result = await gateway({ fetchImpl }).request({
      url: "https://internal.example.org:8443/hook",
      method: "POST",
      body: { slug: "hello" },
      headers: { "x-plugin": "demo" },
    });

    expect(calls[0]).toBe("https://internal.example.org:8443/hook");
    expect(result.status).toBe(200);
    expect(result.json).toEqual({ ok: true });
  });

  it("follows redirects up to the configured limit", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/start") {
        return new Response(null, { status: 302, headers: { location: "/middle" } });
      }
      if (url.pathname === "/middle") {
        return new Response(null, { status: 307, headers: { location: "https://elsewhere.example/final" } });
      }
      return new Response("done", { headers: { "content-type": "text/plain" } });
    }) as unknown as typeof fetch;

    const result = await gateway({ fetchImpl }).request({ url: "https://a.example/start" });
    expect(result.status).toBe(200);
    expect(result.text).toBe("done");
    expect(result.url).toBe("https://elsewhere.example/final");
  });

  it("stops after too many redirects", async () => {
    const fetchImpl = (async () =>
      new Response(null, { status: 302, headers: { location: "https://loop.example" } })) as unknown as typeof fetch;
    await expect(gateway({ fetchImpl, limits: { maxRedirects: 2 } }).request({ url: "https://loop.example" })).rejects.toThrow(
      /重定向/,
    );
  });

  it("caps the response body and flags truncation", async () => {
    const fetchImpl = (async () => new Response("x".repeat(5000))) as unknown as typeof fetch;
    const result = await gateway({ fetchImpl, limits: { maxResponseBytes: 100 } }).request({ url: "https://a.example" });
    expect(result.text).toHaveLength(100);
    expect(result.truncated).toBe(true);
    expect(result.json).toBeNull();
  });

  it("enforces the per-execution request budget", async () => {
    const fetchImpl = (async () => new Response("ok")) as unknown as typeof fetch;
    const client = gateway({ fetchImpl, limits: { maxRequests: 2 } });
    await client.request({ url: "https://a.example/1" });
    await client.request({ url: "https://a.example/2" });
    await expect(client.request({ url: "https://a.example/3" })).rejects.toThrow(/最多发起 2 个网络请求/);
  });

  it("aborts a request after the timeout", async () => {
    const fetchImpl = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    await expect(gateway({ fetchImpl, limits: { timeoutMs: 10 } }).request({ url: "https://a.example" })).rejects.toThrow(
      /超时/,
    );
  });

  it("shares one response for identical in-flight calls and only charges one request", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response("ok");
    }) as unknown as typeof fetch;
    const client = gateway({ fetchImpl, limits: { maxRequests: 1 } });
    const [a, b] = await Promise.all([
      client.request({ url: "https://api.example.com/same" }),
      client.request({ url: "https://api.example.com/same" }),
    ]);
    expect(calls).toBe(1);
    expect(a.text).toBe("ok");
    expect(b.text).toBe("ok");
  });

  it("does not dedupe different bodies", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response("ok");
    }) as unknown as typeof fetch;
    const client = gateway({ fetchImpl });
    await client.request({ url: "https://api.example.com/x", method: "POST", body: "a" });
    await client.request({ url: "https://api.example.com/x", method: "POST", body: "b" });
    expect(calls).toBe(2);
  });

  it("adds a fallback User-Agent when the plugin omits one", async () => {
    const seen: Record<string, string>[] = [];
    const fetchImpl = ((_: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init?.headers as Record<string, string>);
      return Promise.resolve(new Response("ok"));
    }) as unknown as typeof fetch;
    await gateway({ fetchImpl }).request({ url: "https://api.example.com/x" });
    expect(seen[0]?.["user-agent"]).toBe(DEFAULT_USER_AGENT);

    await gateway({ fetchImpl, limits: {} }).request({
      url: "https://api.example.com/y",
      headers: { "user-agent": "custom-agent" },
    });
    expect(seen[1]?.["user-agent"]).toBe("custom-agent");
  });

  it("audits host and path without the query string", async () => {
    const logs: string[] = [];
    const fetchImpl = (async () => new Response("ok")) as unknown as typeof fetch;
    await gateway({ fetchImpl, logger: (_level, message) => logs.push(message) }).request({
      url: "https://api.example.com/hook?token=secret",
    });
    expect(logs.join(" ")).toContain("api.example.com/hook");
    expect(logs.join(" ")).not.toContain("secret");
  });
});
