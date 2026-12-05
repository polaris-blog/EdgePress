import { describe, expect, it } from "vitest";
import {
  callPluginContentHook,
  callPluginFilter,
  callPluginHook,
  inspectPluginSource,
  type QuickJSPlugin,
} from "../src/worker/plugins/quickjs";
import { createNetworkGateway } from "../src/worker/plugins/network";
import { createPluginDataContext, type PluginDataRepos } from "../src/worker/plugins/data";

const NETWORK_PLUGIN = `plugin({
  id: "net-demo",
  name: "Net Demo",
  version: "1.0.0",
  permissions: ["net:api.example.com"],
  hooks: {
    "post.published": (ctx, payload) => {
      var first = ctx.fetch("https://api.example.com/hook", {
        method: "POST",
        body: { slug: payload.post.slug }
      });
      var second = ctx.fetch("https://api.example.com/second");
      ctx.log("status=" + first.status + " json=" + first.json.slug + " second=" + second.text);
    }
  },
  filters: {
    "head.afterRender": (ctx, html) => {
      var banner = ctx.fetch("https://api.example.com/banner");
      return html + "<!--" + banner.text + "-->";
    }
  }
});`;

const SYNC_PLUGIN = `plugin({
  id: "sync-demo",
  name: "Sync Demo",
  version: "1.0.0",
  hooks: {
    "post.published": (ctx, payload) => {
      ctx.log("fetch=" + typeof ctx.fetch + " title=" + payload.post.title);
    }
  },
  filters: {
    "head.afterRender": (ctx, html) => html + "<meta name=sync>"
  }
});`;

const DATA_PLUGIN = `plugin({
  id: "data-demo",
  name: "Data Demo",
  version: "1.0.0",
  permissions: ["store", "content.read"],
  hooks: {
    "post.published": (ctx, payload) => {
      ctx.store.set("last", payload.post.slug);
      var saved = ctx.store.get("last");
      var posts = ctx.content.listPosts({ limit: 2 });
      ctx.log("saved=" + saved + " posts=" + posts.items.length + " settings=" + ctx.settings.get("site_title"));
    }
  }
});`;

const SETTINGS_PLUGIN = `plugin({
  id: "settings-demo",
  name: "Settings Demo",
  version: "1.0.0",
  hooks: {
    "post.published": (ctx) => {
      ctx.log("title=" + ctx.settings.get("site_title"));
    }
  }
});`;

const CONTENT_PLUGIN = `plugin({
  id: "content-demo",
  name: "Content Demo",
  version: "1.0.0",
  hooks: {
    "post.beforeCreate": (ctx, payload) => {
      if (payload.post.title === "blocked") {
        ctx.reject("标题不允许");
        return;
      }
      return { title: payload.post.title + " · EdgePress", excerpt: "自动摘要", status: "published" };
    },
    "comment.beforeCreate": (ctx, payload) => {
      if (payload.comment.content.indexOf("spam") >= 0) return { status: "spam" };
      return { author_name: payload.comment.author_name + "（访客）" };
    }
  }
});`;

const BROKEN_PLUGIN = `plugin({
  id: "broken-demo",
  name: "Broken Demo",
  version: "1.0.0",
  hooks: {
    "post.published": () => { throw new Error("boom"); }
  }
});`;

const LOOP_PLUGIN = `plugin({
  id: "loop-demo",
  name: "Loop Demo",
  version: "1.0.0",
  hooks: {
    "post.published": () => { while (true) {} }
  }
});`;

function makePlugin(source: string, permissions: string[] = []): QuickJSPlugin {
  return {
    id: "net-demo",
    source,
    config: {},
    manifest: {
      id: "net-demo",
      name: "Net Demo",
      version: "1.0.0",
      description: "",
      author: "",
      entry: "quickjs",
      minVersion: "1.0.0",
      permissions,
      hooks: ["post.published"],
      filters: ["head.afterRender"],
    },
  };
}

function fakeFetch(url: string): Response {
  if (url.endsWith("/banner")) {
    return new Response("<meta name=banner>", { headers: { "content-type": "text/html" } });
  }
  if (url.endsWith("/second")) {
    return new Response("second-body", { headers: { "content-type": "text/plain" } });
  }
  return new Response('{"slug":"hello"}', { headers: { "content-type": "application/json" } });
}

function gateway() {
  return createNetworkGateway({
    pluginId: "net-demo",
    fetchImpl: ((input: string) => Promise.resolve(fakeFetch(input))) as unknown as typeof fetch,
  });
}

function dataContext(permissions: string[]) {
  const state = new Map<string, string>();
  const repos: PluginDataRepos = {
    state: {
      async get(key) {
        return state.get(key) ?? null;
      },
      async put(key, value) {
        state.set(key, value);
      },
      async delete(key) {
        return state.delete(key);
      },
      async keys() {
        return [...state.keys()];
      },
      async count() {
        return state.size;
      },
    },
    cache: {
      async get() {
        return null;
      },
      async put() {},
      async delete() {},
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
      return { site_title: "EdgePress" };
    },
  };
  return createPluginDataContext({ pluginId: "data-demo", permissions, repos });
}

describe("asyncify plugin sandbox", () => {
  it("awaits two sequential host requests and returns response data", async () => {
    const plugin = makePlugin(NETWORK_PLUGIN, ["net:api.example.com"]);
    const result = await callPluginHook(
      plugin,
      "post.published",
      { post: { slug: "hello" } },
      { network: { gateway: gateway() } },
    );

    expect(result.error).toBeUndefined();
    expect(result.logs).toHaveLength(1);
    expect(result.logs[0]?.message).toContain("status=200");
    expect(result.logs[0]?.message).toContain("json=hello");
    expect(result.logs[0]?.message).toContain("second=second-body");
  });

  it("keeps async filter return values intact", async () => {
    const plugin = makePlugin(NETWORK_PLUGIN, ["net:api.example.com"]);
    const result = await callPluginFilter(plugin, "head.afterRender", "<head></head>", {}, { network: { gateway: gateway() } });

    expect(result.error).toBeUndefined();
    expect(result.value).toBe("<head></head><!--<meta name=banner>-->");
  });

  it("reaches any host once net: is declared, with no whitelist", async () => {
    const plugin = makePlugin(NETWORK_PLUGIN, ["net:internal.example.org"]);
    const result = await callPluginHook(
      plugin,
      "post.published",
      { post: { slug: "hello" } },
      { network: { gateway: gateway() } },
    );
    expect(result.error).toBeUndefined();
    expect(result.logs[0]?.message).toContain("status=200");
  });

  it("rejects ctx.fetch without a net: declaration", async () => {
    const plugin = makePlugin(NETWORK_PLUGIN);
    const result = await callPluginHook(plugin, "post.published", { post: { slug: "x" } }, { network: { gateway: gateway() } });
    expect(result.error).toContain("未声明联网权限");
  });

  it("exposes ctx.store / ctx.content / ctx.settings synchronously", async () => {
    const plugin = makePlugin(DATA_PLUGIN, ["store", "content.read"]);
    const result = await callPluginHook(
      plugin,
      "post.published",
      { post: { slug: "hello" } },
      { data: dataContext(["store", "content.read"]) },
    );
    expect(result.error).toBeUndefined();
    expect(result.logs[0]?.message).toBe("saved=hello posts=0 settings=EdgePress");
  });

  it("rejects ctx.store without the store permission", async () => {
    const plugin = makePlugin(DATA_PLUGIN, ["content.read"]);
    const result = await callPluginHook(plugin, "post.published", { post: { slug: "x" } }, {
      data: dataContext(["content.read"]),
    });
    expect(result.error).toContain("ctx.store");
    expect(result.error).toContain("store 权限");
  });

  it("returns a post patch from post.beforeCreate", async () => {
    const plugin = makePlugin(CONTENT_PLUGIN);
    const result = await callPluginContentHook(plugin, "post.beforeCreate", {
      post: { title: "Hello" },
      user: { id: 1, role: "administrator" },
    });
    expect(result.error).toBeUndefined();
    expect(result.rejected).toBeUndefined();
    expect(result.value).toEqual({ title: "Hello · EdgePress", excerpt: "自动摘要", status: "published" });
  });

  it("stops the save through ctx.reject", async () => {
    const plugin = makePlugin(CONTENT_PLUGIN);
    const result = await callPluginContentHook(plugin, "post.beforeCreate", {
      post: { title: "blocked" },
      user: { id: 1, role: "administrator" },
    });
    expect(result.rejected).toBe("标题不允许");
    expect(result.value).toBeUndefined();
  });

  it("patches comment fields before creation", async () => {
    const plugin = makePlugin(CONTENT_PLUGIN);
    const normal = await callPluginContentHook(plugin, "comment.beforeCreate", {
      comment: { author_name: "Tom", content: "hi" },
    });
    expect(normal.value).toEqual({ author_name: "Tom（访客）" });
    const spam = await callPluginContentHook(plugin, "comment.beforeCreate", {
      comment: { author_name: "Bot", content: "buy spam now" },
    });
    expect(spam.value).toEqual({ status: "spam" });
  });

  it("exposes ctx.settings without a manifest permission", async () => {
    const plugin = makePlugin(SETTINGS_PLUGIN);
    const result = await callPluginHook(plugin, "post.published", {}, { data: dataContext([]) });
    expect(result.error).toBeUndefined();
    expect(result.logs[0]?.message).toBe("title=EdgePress");
  });

  it("exposes no ctx.fetch to plugins that never use it", async () => {
    const plugin = makePlugin(SYNC_PLUGIN);
    const result = await callPluginHook(plugin, "post.published", { post: { title: "Hi" } });
    expect(result.error).toBeUndefined();
    expect(result.logs[0]?.message).toBe("fetch=undefined title=Hi");
  });

  it("applies sync filter values", async () => {
    const plugin = makePlugin(SYNC_PLUGIN);
    const result = await callPluginFilter(plugin, "head.afterRender", "<head></head>", {});
    expect(result.value).toBe("<head></head><meta name=sync>");
  });

  it("isolates thrown plugin errors", async () => {
    const plugin = makePlugin(BROKEN_PLUGIN);
    const result = await callPluginHook(plugin, "post.published", {});
    expect(result.error).toContain("boom");
  });

  it("interrupts runaway loops", async () => {
    const plugin = makePlugin(LOOP_PLUGIN);
    const result = await callPluginHook(plugin, "post.published", {});
    expect(result.error).toBeTruthy();
    expect(result.error).toContain("指令预算");
  });

  it("reads manifests with the sync inspector", async () => {
    const manifest = await inspectPluginSource(NETWORK_PLUGIN);
    expect(manifest.id).toBe("net-demo");
    expect(manifest.permissions).toEqual(["net:api.example.com"]);
    expect(manifest.filters).toEqual(["head.afterRender"]);
  });
});
