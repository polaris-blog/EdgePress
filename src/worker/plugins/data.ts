/**
 * Data capabilities exposed to plugins: a per-plugin key/value store, a TTL
 * cache, read-only content queries and a whitelisted view of site settings.
 *
 * Every method is async on the host side and becomes a synchronous call inside
 * QuickJS (`ctx.store.get(...)`), so plugins that use them run on the asyncify
 * engine. Repos are injected so the sandbox can be tested without D1.
 */
import type { Env } from "../types";
import { getPostBySlug, listPublished } from "../repositories/posts";
import { getSettings } from "../repositories/settings";
import { listCategories, listTags } from "../repositories/taxonomies";
import {
  countPluginState,
  deletePluginState,
  getPluginState,
  listPluginStateKeys,
  putPluginState,
} from "../repositories/plugin-state";
import { cacheDelete, cacheGet, cachePut } from "../services/cache";

export const PLUGIN_DATA_LIMITS = {
  maxStateKeys: 200,
  maxValueBytes: 64 * 1024,
  maxKeyLength: 120,
  defaultCacheTtl: 300,
  minCacheTtl: 1,
  maxCacheTtl: 86_400,
  maxListLimit: 20,
  maxListPage: 100,
} as const;

/** Permissions that unlock a data capability (and the asyncify engine). */
export const DATA_PERMISSIONS = ["store", "cache", "content.read"] as const;
export type DataPermission = (typeof DATA_PERMISSIONS)[number];

/** Settings a plugin may read; credentials and internal versions stay hidden. */
const SETTINGS_ALLOWLIST = new Set([
  "site_initialized",
  "site_title",
  "site_description",
  "site_url",
  "site_footer_text",
  "timezone",
  "language",
  "posts_per_page",
  "active_theme",
  "comments_enabled",
  "comments_require_approval",
  "seo_title_suffix",
  "seo_default_description",
  "seo_keywords",
  "og_image",
  "cache_enabled",
  "permalink_pattern",
]);

/** `ctx.settings` needs the async host call but no manifest permission. */
export function sourceUsesSettings(source: string): boolean {
  return /\bctx\s*\.\s*settings\b/.test(source);
}

export function hasPermission(permissions: string[] | undefined, permission: string): boolean {
  return (permissions ?? []).some((entry) => typeof entry === "string" && entry.trim() === permission);
}

export interface PluginPostSummary {
  id: number;
  title: string;
  slug: string;
  excerpt: string;
  cover_image: string;
  reading_time: number;
  published_at: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  tags?: { name: string; slug: string }[];
}

export interface PluginPostDetail extends PluginPostSummary {
  updated_at: string;
  views: number;
  content_md: string;
}

export interface PluginDataRepos {
  state: {
    get(key: string): Promise<string | null>;
    put(key: string, value: string): Promise<void>;
    delete(key: string): Promise<boolean>;
    keys(): Promise<string[]>;
    count(): Promise<number>;
  };
  cache: {
    get(key: string): Promise<unknown | null>;
    put(key: string, value: unknown, ttl: number): Promise<void>;
    delete(key: string): Promise<void>;
  };
  content: {
    listPosts(input: {
      page: number;
      perPage: number;
      category?: string;
      tag?: string;
    }): Promise<{ items: PluginPostSummary[]; total: number; page: number; totalPages: number }>;
    getPost(slug: string): Promise<PluginPostDetail | null>;
    listCategories(): Promise<{ id: number; name: string; slug: string; post_count?: number }[]>;
    listTags(): Promise<{ id: number; name: string; slug: string; post_count?: number }[]>;
  };
  settings(): Promise<Record<string, unknown>>;
}

function toSummary(post: {
  id: number;
  title: string;
  slug: string;
  excerpt: string;
  cover_image: string;
  reading_time: number;
  published_at: string | null;
  category_name?: string | null;
  category_slug?: string | null;
  tags?: { name: string; slug: string }[];
}): PluginPostSummary {
  return {
    id: post.id,
    title: post.title,
    slug: post.slug,
    excerpt: post.excerpt,
    cover_image: post.cover_image,
    reading_time: post.reading_time,
    published_at: post.published_at,
    category_name: post.category_name ?? null,
    category_slug: post.category_slug ?? null,
    tags: (post.tags ?? []).map((tag) => ({ name: tag.name, slug: tag.slug })),
  };
}

export function bindPluginDataRepos(env: Env, pluginId: string): PluginDataRepos {
  const namespace = `plugin:${pluginId}:`;
  return {
    state: {
      async get(key) {
        const row = await getPluginState(env, pluginId, key);
        return row?.value ?? null;
      },
      put: (key, value) => putPluginState(env, pluginId, key, value),
      delete: (key) => deletePluginState(env, pluginId, key),
      keys: () => listPluginStateKeys(env, pluginId),
      count: () => countPluginState(env, pluginId),
    },
    cache: {
      get: (key) => cacheGet<unknown>(env.CACHE, namespace + key),
      put: (key, value, ttl) => cachePut(env.CACHE, namespace + key, value, ttl),
      delete: (key) => cacheDelete(env.CACHE, [namespace + key]),
    },
    content: {
      async listPosts(input) {
        const result = await listPublished(env, {
          page: input.page,
          perPage: input.perPage,
          categorySlug: input.category,
          tagSlug: input.tag,
        });
        return {
          items: result.items.map(toSummary),
          total: result.total,
          page: result.page,
          totalPages: result.totalPages,
        };
      },
      async getPost(slug) {
        const post = await getPostBySlug(env, "post", slug);
        if (!post) return null;
        return {
          ...toSummary(post),
          updated_at: post.updated_at,
          views: post.views,
          content_md: post.content_md,
        };
      },
      async listCategories() {
        const rows = await listCategories(env);
        return rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug, post_count: row.post_count }));
      },
      async listTags() {
        const rows = await listTags(env);
        return rows.map((row) => ({ id: row.id, name: row.name, slug: row.slug, post_count: row.post_count }));
      },
    },
    async settings() {
      return pickSettings(await getSettings(env) as unknown as Record<string, unknown>);
    },
  };
}

export function pickSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (SETTINGS_ALLOWLIST.has(key)) output[key] = value;
  }
  return output;
}

export function normalizeStateKey(input: unknown): string {
  const key = typeof input === "string" ? input.trim() : "";
  if (!key) throw new Error("ctx.store 需要非空的 key。");
  if (key.length > PLUGIN_DATA_LIMITS.maxKeyLength) {
    throw new Error(`ctx.store 的 key 不能超过 ${PLUGIN_DATA_LIMITS.maxKeyLength} 个字符。`);
  }
  if (!/^[A-Za-z0-9._:-]+$/.test(key)) {
    throw new Error("ctx.store 的 key 只能包含字母、数字与 . _ : -");
  }
  return key;
}

export function serializeStateValue(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value ?? null);
  } catch {
    throw new Error("ctx.store 的值必须可以序列化为 JSON。");
  }
  if (text === undefined) text = "null";
  if (text.length > PLUGIN_DATA_LIMITS.maxValueBytes) {
    throw new Error(`ctx.store 的值不能超过 ${PLUGIN_DATA_LIMITS.maxValueBytes / 1024}KB。`);
  }
  return text;
}

export function parseStateValue(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function normalizeCacheTtl(input: unknown): number {
  const ttl = typeof input === "number" && Number.isFinite(input) ? Math.trunc(input) : PLUGIN_DATA_LIMITS.defaultCacheTtl;
  return Math.min(PLUGIN_DATA_LIMITS.maxCacheTtl, Math.max(PLUGIN_DATA_LIMITS.minCacheTtl, ttl));
}

function normalizeLimit(input: unknown, fallback: number, max: number): number {
  const value = typeof input === "number" && Number.isFinite(input) ? Math.trunc(input) : fallback;
  return Math.min(max, Math.max(1, value));
}

export interface PluginDataContext {
  readonly enabled: { store: boolean; cache: boolean; content: boolean };
  store: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<boolean>;
    delete(key: string): Promise<boolean>;
    keys(): Promise<string[]>;
  };
  cache: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown, ttl?: number): Promise<boolean>;
    delete(key: string): Promise<boolean>;
  };
  content: {
    getPost(slug: string): Promise<PluginPostDetail | null>;
    listPosts(input?: { page?: number; limit?: number; category?: string; tag?: string }): Promise<{
      items: PluginPostSummary[];
      total: number;
      page: number;
      totalPages: number;
    }>;
    listCategories(): Promise<{ id: number; name: string; slug: string; post_count?: number }[]>;
    listTags(): Promise<{ id: number; name: string; slug: string; post_count?: number }[]>;
  };
  settings: {
    get(key?: string): Promise<unknown>;
  };
}

export function createPluginDataContext(options: {
  pluginId: string;
  permissions: string[];
  repos: PluginDataRepos;
}): PluginDataContext {
  const { repos, permissions } = options;
  const enabled = {
    store: hasPermission(permissions, "store"),
    cache: hasPermission(permissions, "cache"),
    content: hasPermission(permissions, "content.read"),
  };

  const ensure = (capability: keyof typeof enabled): void => {
    if (!enabled[capability]) {
      throw new Error(`插件未声明 ${capability === "content" ? "content.read" : capability} 权限，无法使用该 API。`);
    }
  };

  const readKey = (input: unknown): string => {
    const key = typeof input === "string" ? input.trim() : "";
    if (!key) throw new Error("需要非空的 key。");
    if (key.length > PLUGIN_DATA_LIMITS.maxKeyLength) {
      throw new Error(`key 不能超过 ${PLUGIN_DATA_LIMITS.maxKeyLength} 个字符。`);
    }
    return key;
  };

  return {
    enabled,
    store: {
      async get(key) {
        ensure("store");
        return parseStateValue(await repos.state.get(normalizeStateKey(key)));
      },
      async set(key, value) {
        ensure("store");
        const normalized = normalizeStateKey(key);
        const serialized = serializeStateValue(value);
        const exists = (await repos.state.get(normalized)) !== null;
        if (!exists && (await repos.state.count()) >= PLUGIN_DATA_LIMITS.maxStateKeys) {
          throw new Error(`每个插件最多保存 ${PLUGIN_DATA_LIMITS.maxStateKeys} 个 ctx.store 键。`);
        }
        await repos.state.put(normalized, serialized);
        return true;
      },
      async delete(key) {
        ensure("store");
        return repos.state.delete(normalizeStateKey(key));
      },
      async keys() {
        ensure("store");
        return repos.state.keys();
      },
    },
    cache: {
      async get(key) {
        ensure("cache");
        return repos.cache.get(readKey(key));
      },
      async set(key, value, ttl) {
        ensure("cache");
        const serialized = serializeStateValue(value);
        await repos.cache.put(readKey(key), JSON.parse(serialized), normalizeCacheTtl(ttl));
        return true;
      },
      async delete(key) {
        ensure("cache");
        await repos.cache.delete(readKey(key));
        return true;
      },
    },
    content: {
      async getPost(slug) {
        ensure("content");
        const value = typeof slug === "string" ? slug.trim() : "";
        if (!value) throw new Error("ctx.content.getPost 需要文章 slug。");
        return repos.content.getPost(value);
      },
      async listPosts(input = {}) {
        ensure("content");
        const page = normalizeLimit(input.page, 1, PLUGIN_DATA_LIMITS.maxListPage);
        const perPage = normalizeLimit(input.limit, 10, PLUGIN_DATA_LIMITS.maxListLimit);
        const category = typeof input.category === "string" && input.category.trim() ? input.category.trim() : undefined;
        const tag = typeof input.tag === "string" && input.tag.trim() ? input.tag.trim() : undefined;
        return repos.content.listPosts({ page, perPage, category, tag });
      },
      async listCategories() {
        ensure("content");
        return repos.content.listCategories();
      },
      async listTags() {
        ensure("content");
        return repos.content.listTags();
      },
    },
    settings: {
      async get(key) {
        // Filter again here: the repo already trims, but the context must not
        // leak non-whitelisted keys even if a custom repo forgets to.
        const settings = pickSettings(await repos.settings());
        if (typeof key === "string" && key.trim()) return settings[key.trim()] ?? null;
        return settings;
      },
    },
  };
}
