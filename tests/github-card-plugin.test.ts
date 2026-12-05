import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { callPluginFilter, inspectPluginSource, type QuickJSPlugin } from "../src/worker/plugins/quickjs";
import { createPluginDataContext, type PluginDataRepos } from "../src/worker/plugins/data";
import type { NetworkGateway, NetworkResponse } from "../src/worker/plugins/network";

const SOURCE = readFileSync(join(process.cwd(), "plugins/github-card/plugin.js"), "utf8");

const REPO_PAYLOAD = {
  full_name: "withastro/astro",
  description: "The web framework for content-driven websites.",
  stargazers_count: 12_345,
  forks_count: 678,
  language: "TypeScript",
  owner: { avatar_url: "https://avatars.githubusercontent.com/u/1?v=4" },
  html_url: "https://github.com/withastro/astro",
};

function plugin(config: Record<string, unknown> = {}): QuickJSPlugin {
  return {
    id: "github-card",
    source: SOURCE,
    config,
    manifest: {
      id: "github-card",
      name: "GitHub 仓库卡片",
      version: "1.0.0",
      description: "",
      author: "",
      entry: "quickjs",
      minVersion: "1.0.0",
      permissions: ["net:*", "cache"],
      hooks: [],
      filters: ["post.content"],
    },
  };
}

function gateway(counter: { calls: number }, response: NetworkResponse): NetworkGateway {
  return {
    async request() {
      counter.calls += 1;
      return response;
    },
  };
}

function jsonResponse(payload: unknown, status = 200): NetworkResponse {
  return {
    url: "https://api.github.com/repos/withastro/astro",
    status,
    ok: status >= 200 && status < 300,
    headers: { "content-type": "application/json" },
    text: JSON.stringify(payload),
    json: status >= 200 && status < 300 ? payload : null,
    truncated: false,
  };
}

function dataContext() {
  const cache = new Map<string, unknown>();
  const repos: PluginDataRepos = {
    state: {
      async get() {
        return null;
      },
      async put() {},
      async delete() {
        return false;
      },
      async keys() {
        return [];
      },
      async count() {
        return 0;
      },
    },
    cache: {
      async get(key) {
        return cache.get(key) ?? null;
      },
      async put(key, value) {
        cache.set(key, value);
      },
      async delete(key) {
        cache.delete(key);
      },
    },
    content: {
      async listPosts(input) {
        return { items: [], total: 0, page: input.page, totalPages: 1 };
      },
      async getPost() {
        return null;
      },
      async listCategories() {
        return [];
      },
      async listTags() {
        return [];
      },
    },
    async settings() {
      return {};
    },
  };
  return {
    cache,
    context: createPluginDataContext({ pluginId: "github-card", permissions: ["cache"], repos }),
  };
}

async function render(
  html: string,
  options: { counter: { calls: number }; response?: NetworkResponse; config?: Record<string, unknown> },
): Promise<string> {
  const { cache, context } = dataContext();
  const result = await callPluginFilter(
    plugin(options.config),
    "post.content",
    html,
    { path: "/post/hello" },
    {
      network: { gateway: gateway(options.counter, options.response ?? jsonResponse(REPO_PAYLOAD)) },
      data: context,
    },
  );
  expect(result.error).toBeUndefined();
  expect(cache.size).toBe(options.counter.calls > 0 ? 1 : 0);
  return result.value;
}

describe("github-card plugin", () => {
  it("passes manifest validation (post.content filter is supported)", async () => {
    const manifest = await inspectPluginSource(SOURCE);
    expect(manifest.id).toBe("github-card");
    expect(manifest.filters).toEqual(["post.content"]);
    expect(manifest.permissions).toEqual(["net:*", "cache"]);
  });

  it("renders a repository card", async () => {
    const counter = { calls: 0 };
    const html = await render("<p>[[github:withastro/astro]]</p>", { counter });
    expect(counter.calls).toBe(1);
    expect(html).toContain('href="https://github.com/withastro/astro"');
    expect(html).toContain('src="https://avatars.githubusercontent.com/u/1?v=4"');
    expect(html).toContain("withastro/astro");
    expect(html).toContain("The web framework for content-driven websites.");
    expect(html).toContain("★");
    expect(html).toContain("12.3k");
    expect(html).toContain("678");
    expect(html).toContain("TypeScript");
    expect(html).toContain("#3178c6");
  });

  it("supports the short [[gh:]] form and leaves other text untouched", async () => {
    const counter = { calls: 0 };
    const html = await render("<p>see [[gh:facebook/react]] please</p>", { counter });
    expect(html).toContain("facebook/react");
    expect(html.startsWith("<p>see ")).toBe(true);
    expect(html.endsWith(" please</p>")).toBe(true);
  });

  it("escapes markup coming from the repository description", async () => {
    const counter = { calls: 0 };
    const html = await render("<p>[[github:evil/repo]]</p>", {
      counter,
      response: jsonResponse({
        ...REPO_PAYLOAD,
        full_name: "evil/repo<svg onload=alert(1)>",
        description: "<script>alert(1)</script>",
      }),
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<svg");
    expect(html).toContain("&lt;script&gt;");
    // The heading always comes from the [[github:owner/repo]] marker.
    expect(html).toContain(">evil/repo<");
  });

  it("reuses the cached payload on the next render", async () => {
    const counter = { calls: 0 };
    const { cache, context } = dataContext();
    const host = {
      network: { gateway: gateway(counter, jsonResponse(REPO_PAYLOAD)) },
      data: context,
    };
    const first = await callPluginFilter(plugin(), "post.content", "<p>[[github:withastro/astro]]</p>", {}, host);
    const second = await callPluginFilter(plugin(), "post.content", "<p>[[github:withastro/astro]]</p>", {}, host);
    expect(counter.calls).toBe(1);
    expect(cache.size).toBe(1);
    expect(first.value).toContain("withastro/astro");
    expect(second.value).toContain("withastro/astro");
  });

  it("falls back to a link when the API fails", async () => {
    const counter = { calls: 0 };
    const html = await render("<p>[[github:missing/repo]]</p>", {
      counter,
      response: jsonResponse({ message: "Not Found" }, 404),
    });
    expect(html).toContain('href="https://github.com/missing/repo"');
    expect(html).toContain("暂时无法获取仓库信息");
  });

  it("skips the network when there is no marker", async () => {
    const counter = { calls: 0 };
    const html = await render("<p>plain content</p>", { counter });
    expect(counter.calls).toBe(0);
    expect(html).toBe("<p>plain content</p>");
  });
});
