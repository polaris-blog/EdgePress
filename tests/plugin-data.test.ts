import { describe, expect, it } from "vitest";
import {
  createPluginDataContext,
  normalizeCacheTtl,
  normalizeStateKey,
  parseStateValue,
  pickSettings,
  PLUGIN_DATA_LIMITS,
  serializeStateValue,
  type PluginDataRepos,
} from "../src/worker/plugins/data";

function fakeRepos() {
  const state = new Map<string, string>();
  const cache = new Map<string, unknown>();
  const calls = { listPosts: [] as unknown[] };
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
        calls.listPosts.push(input);
        return { items: [], total: 0, page: input.page, totalPages: 1 };
      },
      async getPost(slug) {
        return {
          id: 1,
          title: "Hello",
          slug,
          excerpt: "",
          cover_image: "",
          reading_time: 1,
          published_at: null,
          updated_at: "",
          views: 0,
          content_md: "# Hello",
        };
      },
      async listCategories() {
        return [{ id: 1, name: "News", slug: "news", post_count: 2 }];
      },
      async listTags() {
        return [];
      },
    },
    async settings() {
      return { site_title: "EdgePress", content_version: "42", og_image: "/cover.png" };
    },
  };
  return { repos, state, cache, calls };
}

describe("data helpers", () => {
  it("validates state keys", () => {
    expect(normalizeStateKey("last-sync")).toBe("last-sync");
    expect(() => normalizeStateKey("")).toThrow(/非空/);
    expect(() => normalizeStateKey("a".repeat(PLUGIN_DATA_LIMITS.maxKeyLength + 1))).toThrow(/不能超过/);
    expect(() => normalizeStateKey("bad key!")).toThrow(/只能包含/);
  });

  it("serialises values and enforces the size cap", () => {
    expect(serializeStateValue({ a: 1 })).toBe('{"a":1}');
    expect(serializeStateValue(undefined)).toBe("null");
    expect(parseStateValue('{"a":1}')).toEqual({ a: 1 });
    expect(parseStateValue(null)).toBeNull();
    expect(() => serializeStateValue("x".repeat(PLUGIN_DATA_LIMITS.maxValueBytes))).toThrow(/不能超过/);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => serializeStateValue(circular)).toThrow(/JSON/);
  });

  it("clamps cache ttl", () => {
    expect(normalizeCacheTtl(undefined)).toBe(PLUGIN_DATA_LIMITS.defaultCacheTtl);
    expect(normalizeCacheTtl(0)).toBe(PLUGIN_DATA_LIMITS.minCacheTtl);
    expect(normalizeCacheTtl(999_999)).toBe(PLUGIN_DATA_LIMITS.maxCacheTtl);
  });

  it("hides non whitelisted settings", () => {
    const picked = pickSettings({ site_title: "EP", content_version: "9", active_theme: "default" });
    expect(picked).toEqual({ site_title: "EP", active_theme: "default" });
  });
});

describe("createPluginDataContext", () => {
  it("requires the matching permission", async () => {
    const { repos } = fakeRepos();
    const context = createPluginDataContext({ pluginId: "demo", permissions: [], repos });
    expect(context.enabled).toEqual({ store: false, cache: false, content: false });
    await expect(context.store.get("x")).rejects.toThrow(/store/);
    await expect(context.cache.get("x")).rejects.toThrow(/cache/);
    await expect(context.content.listPosts()).rejects.toThrow(/content.read/);
    // settings stay readable without any permission, but only whitelisted keys.
    expect(await context.settings.get("site_title")).toBe("EdgePress");
    expect(await context.settings.get("content_version")).toBeNull();
  });

  it("round-trips state and enforces the key budget", async () => {
    const { repos, state } = fakeRepos();
    const context = createPluginDataContext({ pluginId: "demo", permissions: ["store"], repos });
    await context.store.set("cursor", { page: 3 });
    expect(await context.store.get("cursor")).toEqual({ page: 3 });
    expect(await context.store.keys()).toEqual(["cursor"]);
    expect(await context.store.delete("cursor")).toBe(true);
    expect(state.size).toBe(0);

    for (let index = 0; index < PLUGIN_DATA_LIMITS.maxStateKeys; index += 1) {
      state.set(`k${index}`, "null");
    }
    await expect(context.store.set("one-more", 1)).rejects.toThrow(/最多保存/);
    // Updating an existing key never counts against the budget.
    await expect(context.store.set("k0", 1)).resolves.toBe(true);
  });

  it("caches values and clamps ttl", async () => {
    const { repos, cache } = fakeRepos();
    const context = createPluginDataContext({ pluginId: "demo", permissions: ["cache"], repos });
    await context.cache.set("feed", { items: [1, 2] }, 5);
    expect(cache.get("feed")).toEqual({ items: [1, 2] });
    expect(await context.cache.get("feed")).toEqual({ items: [1, 2] });
    await context.cache.delete("feed");
    expect(await context.cache.get("feed")).toBeNull();
  });

  it("clamps content list options", async () => {
    const { repos, calls } = fakeRepos();
    const context = createPluginDataContext({ pluginId: "demo", permissions: ["content.read"], repos });
    await context.content.listPosts({ limit: 999, page: 999 });
    expect(calls.listPosts[0]).toMatchObject({ perPage: PLUGIN_DATA_LIMITS.maxListLimit, page: PLUGIN_DATA_LIMITS.maxListPage });
    await context.content.listPosts({});
    expect(calls.listPosts[1]).toMatchObject({ perPage: 10, page: 1 });
    await expect(context.content.getPost("")).rejects.toThrow(/slug/);
    expect((await context.content.listCategories())[0]?.name).toBe("News");
  });
});
