import type { Context } from "hono";
import type { AppBindings, Env } from "../types";
import type { SiteSettings } from "../../shared/types";
import type { ThemeConfig } from "../../shared/theme";
import { getSettings } from "../repositories/settings";
import { getActiveTheme, type ThemeRuntime } from "../repositories/themes";
import { listCategories, listTags, getCategoryBySlug, getTagBySlug } from "../repositories/taxonomies";
import {
  getAdjacentPosts,
  getPostAdmin,
  getPostBySlug,
  getRelatedPosts,
  listPublished,
  searchPublished,
  type PostRecord,
} from "../repositories/posts";
import { getApprovedCommentTree } from "../repositories/comments";
import { trackVisit } from "../repositories/stats";
import { all } from "../lib/db";
import { normalizePage } from "../lib/pagination";
import { renderThemeTemplate } from "../theme/engine";
import { runFilter } from "../plugins/runtime";
import { getSiteTotals } from "./setup";
import { memo } from "./cache";
import { escapeHtml } from "../lib/html";
import { sanitizeMenu } from "../lib/menu";
import { isProbePath } from "../lib/text";
import type { Category, Tag } from "../repositories/taxonomies";

type Ctx = Context<AppBindings>;

interface SiteBundle {
  settings: SiteSettings;
  theme: ThemeRuntime;
  totals: { posts: number; categories: number; views: number };
  categories: Category[];
  tags: Tag[];
  /** Sanitised menu, valid for the same 30s as the rest of the bundle. */
  menu: { label: string; url: string }[];
}

/**
 * Site-wide data shared by every rendered page. The taxonomy queries are three
 * full-table aggregates, so they are memoized per isolate instead of running on
 * every request (free plan D1 row-read budget).
 */
function siteBundle(env: Env): Promise<SiteBundle> {
  return memo("frontend:site-bundle", 30, async () => {
    const [settings, theme] = await Promise.all([getSettings(env), getActiveTheme(env)]);
    // A partially migrated database must still render a page instead of a 500.
    const [totals, categories, tags] = await Promise.all([
      getSiteTotals(env).catch(() => ({ posts: 0, categories: 0, views: 0 })),
      listCategories(env).catch(() => [] as Category[]),
      listTags(env).catch(() => [] as Tag[]),
    ]);
    // The menu only changes with settings, so validate it once per bundle
    // instead of re-running URL checks on every page render.
    return { settings, theme, totals, categories, tags, menu: sanitizeMenu(settings.menu_json) };
  });
}

export function postUrl(settings: SiteSettings, post: { type: string; slug: string }): string {
  if (post.type === "page") return `/${encodeURIComponent(post.slug)}`;
  const pattern = settings.permalink_pattern || "/post/{slug}";
  return pattern.replace("{slug}", encodeURIComponent(post.slug));
}

/**
 * Called once per URL (up to 5000 sitemap entries, plus every RSS item), so the
 * trailing-slash trim is a cheap string check instead of a regex replace.
 */
function absoluteUrl(siteUrl: string, path: string): string {
  const base = siteUrl.endsWith("/") ? siteUrl.slice(0, -1) : siteUrl;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * Timestamps coming from D1 are already ISO strings; re-parsing 5000 of them
 * just to re-serialise the same value is pure allocation.
 */
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function isoLastmod(value: string): string {
  return ISO_TIMESTAMP.test(value) ? value : new Date(value).toISOString();
}

interface Pagination {
  page: number;
  totalPages: number;
  prevUrl: string | null;
  nextUrl: string | null;
  pages: { n: number; url: string; current: boolean }[];
}

function buildPagination(basePath: string, page: number, totalPages: number, query = ""): Pagination {
  const urlFor = (n: number) => {
    if (!query && basePath === "/") {
      // The homepage is served by the /page/:page route, not by ?page=N.
      return n === 1 ? "/" : `/page/${n}`;
    }
    const separator = query ? `&` : "?";
    if (n === 1) return query ? `${basePath}?${query}` : basePath;
    return `${basePath}${query ? `?${query}${separator}` : "?"}page=${n}`;
  };
  const total = Math.max(1, totalPages);
  let numbers: number[] = [];
  if (total <= 7) numbers = Array.from({ length: total }, (_, i) => i + 1);
  else {
    const window = [page - 1, page, page + 1].filter((n) => n > 1 && n < total);
    numbers = [1, ...window, total];
  }
  return {
    page,
    totalPages: total,
    prevUrl: page > 1 ? urlFor(page - 1) : null,
    nextUrl: page < total ? urlFor(page + 1) : null,
    pages: numbers.map((n) => ({ n, url: urlFor(n), current: n === page })),
  };
}

function jsonLdScript(data: Record<string, unknown>): string {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
}

interface BaseOptions {
  origin: string;
  path: string;
  title: string;
  description: string;
  canonicalPath?: string;
  type?: "website" | "article" | "page";
  ogImage?: string;
  robots?: string;
  jsonLd?: Record<string, unknown>;
  noindex?: boolean;
}

async function baseContext(c: Ctx, options: BaseOptions) {
  const env = c.env;
  const { settings, theme, totals, categories, tags, menu: bundleMenu } = await siteBundle(env);
  const siteUrl = (settings.site_url || options.origin).replace(/\/$/, "");
  const canonicalPath = options.canonicalPath ?? options.path;
  const canonical = /^https?:\/\//i.test(canonicalPath) ? canonicalPath : absoluteUrl(siteUrl, canonicalPath);
  const suffix = settings.seo_title_suffix?.trim();
  const title = options.title
    ? suffix
      ? `${options.title}${suffix}`
      : `${options.title} · ${settings.site_title}`
    : settings.site_title;
  const description = options.description || settings.seo_default_description || settings.site_description;
  const ogImage = options.ogImage || settings.og_image;
  // `bundleMenu` is already sanitised (rows written before validation existed,
  // or restored from a backup, never reach an href unchecked); only the active
  // flag depends on the current path.
  const menu = bundleMenu.map((item) => ({
    label: item.label,
    url: item.url,
    active: item.url === "/" ? options.path === "/" : options.path === item.url || options.path.startsWith(`${item.url}/`),
  }));
  const jsonLd =
    options.jsonLd ??
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: settings.site_title,
      url: siteUrl,
      description: settings.site_description,
      potentialAction: {
        "@type": "SearchAction",
        target: `${siteUrl}/search?q={search_term_string}`,
        "query-input": "required name=search_term_string",
      },
    };
  const head = await runFilter(env, "head.afterRender", "", { path: options.path });
  const footer = await runFilter(env, "footer.afterRender", "", { path: options.path });
  const year = new Date().getUTCFullYear();
  const assetUrl = (value: string) => (value.startsWith("http") ? value : absoluteUrl(siteUrl, value));
  return {
    settings,
    theme,
    categories,
    tags,
    context: {
      site: {
        title: settings.site_title,
        description: settings.site_description,
        url: siteUrl,
        origin: options.origin,
        language: settings.language,
        footer_text: settings.site_footer_text,
        footer_note: "Cloudflare Workers · D1 · KV",
        favicon: settings.site_favicon ? assetUrl(settings.site_favicon) : "",
        year,
        menu,
        post_count: totals.posts,
        category_count: totals.categories,
        total_views: totals.views,
        initialized: settings.site_initialized,
      },
      meta: {
        title,
        description,
        keywords: settings.seo_keywords,
        canonical,
        ogImage: ogImage ? (ogImage.startsWith("http") ? ogImage : absoluteUrl(siteUrl, ogImage)) : "",
        type: options.type ?? "website",
        robots: options.robots || (options.noindex ? "noindex, follow" : ""),
        jsonLd: jsonLdScript(jsonLd),
      },
      request: {
        path: options.path,
        origin: options.origin,
        query: (() => {
          const query: Record<string, string> = {};
          new URL(c.req.url).searchParams.forEach((value, key) => {
            query[key] = value;
          });
          return query;
        })(),
      },
      theme: {
        id: theme.pkg.id,
        name: theme.pkg.name,
        version: theme.version,
        settings: theme.config,
        config: theme.config,
        vars: theme.vars,
        styleUrl: theme.styleUrl,
      },
      categories,
      tags,
      extraHead: head,
      extraFooter: footer,
      bodyClass: "",
      year,
    },
    siteUrl,
  };
}

const PAGE_TTL = 600;

function html(content: string, status = 200, cacheable = true): Response {
  const revalidate = cacheable && status === 200;
  return new Response(content, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": revalidate ? `public, max-age=${PAGE_TTL}` : "no-store",
    },
  });
}

function render(theme: ThemeRuntime, template: string, context: Record<string, unknown>, status = 200): Response {
  try {
    const output = renderThemeTemplate(theme.pkg, template, context);
    return html(output, status);
  } catch (error) {
    console.error("Template render failed", error);
    return new Response(
      `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>模板渲染失败</title></head>
       <body style="font-family:system-ui;padding:40px;max-width:720px;margin:auto">
       <h1>模板渲染失败</h1><p>主题模板存在错误，请检查主题配置或后台日志。</p>
       <pre style="background:#f5f5f5;padding:16px;overflow:auto">${escapeHtml(error instanceof Error ? error.message : String(error))}</pre>
       <p><a href="/admin/">返回后台</a></p></body></html>`,
      { status: 500, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
}

/**
 * Crawlers, link previews and prefetchers must not consume the D1 write budget:
 * a search engine recrawl alone can otherwise double the daily write count.
 */
const NON_HUMAN_AGENT =
  /bot\b|crawl|spider|slurp|preview|prefetch|headless|lighthouse|monitor|pingdom|uptime|validator|scanner|curl|wget|python-requests|python-urllib|go-http-client|java\/|okhttp|axios|node-fetch|undici|libwww|httpclient/i;

function shouldTrack(c: Ctx): boolean {
  const purpose = (c.req.header("sec-purpose") ?? c.req.header("purpose") ?? "").toLowerCase();
  if (purpose.includes("prefetch") || purpose.includes("preview")) return false;
  const userAgent = c.req.header("user-agent") ?? "";
  if (!userAgent) return false;
  return !NON_HUMAN_AGENT.test(userAgent);
}

function track(c: Ctx, path: string, postId?: number) {
  if (!shouldTrack(c)) return;
  try {
    c.executionCtx.waitUntil(
      (async () => {
        // `stats_enabled` lets a site stop paying D1 writes per page view (the
        // Free plan's real ceiling). The settings read is memoised per isolate.
        const settings = await getSettings(c.env).catch(() => null);
        if (settings && settings.stats_enabled === false) return;
        await trackVisit(c.env, path, postId);
      })().catch(() => undefined),
    );
  } catch {
    // no execution context (e.g. tests)
  }
}

function withUrls<T extends { type: string; slug: string; cover_image?: string }>(settings: SiteSettings, posts: T[]): (T & { url: string })[] {
  return posts.map((post) => ({ ...post, url: postUrl(settings, post) }));
}

/**
 * Builds a stable Cache API key. Analytics/UTM query parameters are dropped so
 * they do not each create a separate cache entry, while `page` and `q` (which
 * change the payload) are kept. Only the content version takes part in the
 * variant, so publishing anything invalidates every cached page at once.
 */
function cacheKey(c: Ctx, variant: string): string | null {
  if (c.req.method !== "GET") return null;
  if ((c.req.header("cookie") ?? "").includes("ep_session=")) return null;
  const url = new URL(c.req.url);
  if (url.searchParams.has("comment")) return null;
  const params = new URLSearchParams();
  const page = url.searchParams.get("page");
  if (page && /^\d{1,6}$/.test(page)) params.set("page", page);
  const q = url.searchParams.get("q");
  if (q) params.set("q", q.slice(0, 80));
  params.set("__epv", variant);
  return `${url.origin}${url.pathname}?${params.toString()}`;
}

/**
 * Browsers may reuse the HTML for a minute; the edge keeps it for the full TTL.
 * A browser-side `max-age` equal to the edge TTL would hide newly published
 * content from returning readers even though the cache key already rotated.
 */
const BROWSER_MAX_AGE = 60;

function browserCacheHeader(ttlSeconds: number, browserMaxAge: number, immutable = false): string {
  // Cap the revalidation window: a year-long TTL would otherwise emit an
  // absurd `stale-while-revalidate` value.
  const swr = Math.min(600, Math.max(60, Math.round(ttlSeconds / 2)));
  const suffix = immutable ? ", immutable" : "";
  return `public, max-age=${browserMaxAge}, s-maxage=${ttlSeconds}, stale-while-revalidate=${swr}${suffix}`;
}

interface CacheOptions {
  /** Response statuses worth storing (default: 200 only). */
  statuses?: readonly number[];
  /** Browser-side TTL; defaults to a minute so publishing stays visible. */
  browserMaxAge?: number;
  /** For content-addressed URLs only (e.g. `/theme.css?v=<hash>`). */
  immutable?: boolean;
}

async function withEdgeCache(
  c: Ctx,
  variant: string,
  ttlSeconds: number,
  produce: () => Promise<Response>,
  options: CacheOptions = {},
): Promise<Response> {
  const cacheableStatuses = options.statuses ?? [200];
  const browserMaxAge = Math.min(ttlSeconds, options.browserMaxAge ?? BROWSER_MAX_AGE);
  let key: string | null = null;
  try {
    key = cacheKey(c, variant);
  } catch {
    key = null;
  }
  if (!key) return produce();
  const cache = typeof caches !== "undefined" ? (caches as unknown as { default: Cache }).default : null;
  if (!cache) return produce();
  try {
    const hit = await cache.match(key);
    if (hit) {
      const response = new Response(hit.body, hit);
      response.headers.set("x-edgepress-cache", "HIT");
      response.headers.set("cache-control", browserCacheHeader(ttlSeconds, browserMaxAge, options.immutable));
      return response;
    }
  } catch {
    // cache API unavailable
  }
  const response = await produce();
  if (cacheableStatuses.includes(response.status)) {
    // The stored copy keeps the full TTL so the Cache API entry lives long
    // enough; the browser copy gets the shorter one set below.
    const forCache = new Response(response.clone().body, response);
    forCache.headers.set("cache-control", `public, max-age=${ttlSeconds}`);
    try {
      c.executionCtx.waitUntil(cache.put(key, forCache).catch(() => undefined));
    } catch {
      // ignore
    }
    response.headers.set("cache-control", browserCacheHeader(ttlSeconds, browserMaxAge, options.immutable));
  }
  return response;
}

/** Cache API wrapper for the HTML pages; respects the "cache_enabled" setting. */
async function cachedResponse(
  c: Ctx,
  bundle: Pick<SiteBundle, "settings" | "theme">,
  produce: () => Promise<Response>,
): Promise<Response> {
  const { settings, theme } = bundle;
  if (!settings.cache_enabled) {
    const response = await produce();
    response.headers.set("cache-control", "no-store");
    return response;
  }
  return withEdgeCache(c, `${settings.content_version}-${theme.version}`, PAGE_TTL, produce);
}

/* ------------------------------- pages -------------------------------- */

export async function renderHome(c: Ctx, page = 1): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  const theme = bundle.theme;
  const path = page === 1 ? "/" : `/page/${page}`;
  track(c, path);
  return cachedResponse(c, bundle, async () => {
    const perPage = settings.posts_per_page;
    const [latest, featuredResult] = await Promise.all([
      listPublished(env, { page, perPage }),
      page === 1
        ? // Same three featured posts for every visitor until content changes:
          // memoising per content version removes a query pair per uncached hit.
          memo(`home:featured:${settings.content_version}`, 60, () =>
            listPublished(env, { page: 1, perPage: 3, featured: true }),
          )
        : Promise.resolve(null),
    ]);
    if (page > latest.totalPages && page > 1) return renderNotFound(c);
    const base = await baseContext(c, {
      origin,
      path,
      title: page === 1 ? "" : `第 ${page} 页`,
      description: settings.site_description,
    });
    const context = {
      ...base.context,
      posts: withUrls(settings, latest.items),
      featured: featuredResult ? withUrls(settings, featuredResult.items) : [],
      pagination: buildPagination("/", page, latest.totalPages),
      page_title: page === 1 ? "" : `第 ${page} 页`,
    };
    return render(theme, "index", context);
  });
}

async function buildPostResponse(
  c: Ctx,
  post: PostRecord,
  options: { preview?: boolean } = {},
): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const { settings, theme } = await siteBundle(env);
  const [comments, adjacent, related] = await Promise.all([
    getApprovedCommentTree(env, post.id),
    getAdjacentPosts(env, post),
    getRelatedPosts(env, post, 3),
  ]);
  // The tree contains every approved comment exactly once (deep and orphaned
  // replies are flattened into it), so counting it avoids another D1 query.
  const commentCount = comments.reduce((total, comment) => total + 1 + (comment.replies?.length ?? 0), 0);
  const publicUrl = postUrl(settings, post);
  // Plugins may rewrite the rendered article body (shortcodes, lazy media,
  // ad slots). The result is cached with the page, so it must stay pure.
  const contentHtml = await runFilter(c.env, "post.content", post.content_html, {
    path: publicUrl,
    post: { id: post.id, slug: post.slug, title: post.title },
  });
  const canonical = post.canonical_url || publicUrl;
  const base = await baseContext(c, {
    origin,
    path: options.preview ? c.req.path : publicUrl,
    canonicalPath: canonical,
    title: post.seo_title || post.title,
    description: post.seo_description || post.excerpt,
    type: "article",
    ogImage: post.og_image || post.cover_image,
    robots: options.preview ? "noindex, nofollow" : undefined,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: post.title,
      description: post.seo_description || post.excerpt,
      datePublished: post.published_at,
      dateModified: post.updated_at,
      author: { "@type": "Person", name: post.author_name || settings.site_title },
      image: post.og_image || post.cover_image || undefined,
      mainEntityOfPage: /^https?:\/\//i.test(canonical)
        ? canonical
        : absoluteUrl((settings.site_url || origin).replace(/\/$/, ""), publicUrl),
      // `wordCount` required stripping every tag from the whole article on each
      // render; `timeRequired` (ISO 8601 duration) comes from the stored reading
      // time and is what schema.org consumers actually use.
      timeRequired: `PT${Math.max(1, post.reading_time)}M`,
    },
  });
  const context = {
    ...base.context,
    post: {
      ...post,
      content_html: contentHtml,
      url: publicUrl,
      author_name: post.author_name || "编辑部",
    },
    prev_post: adjacent.previous
      ? { ...adjacent.previous, url: postUrl(settings, { type: "post", slug: adjacent.previous.slug }) }
      : null,
    next_post: adjacent.next
      ? { ...adjacent.next, url: postUrl(settings, { type: "post", slug: adjacent.next.slug }) }
      : null,
    related: withUrls(settings, related),
    comments,
    comment_count: commentCount,
    comments_enabled: settings.comments_enabled,
    comment_notice: c.req.query("comment") ?? "",
    bodyClass: options.preview ? "post-page preview" : "post-page",
  };
  if (!options.preview) track(c, publicUrl, post.id);
  return render(theme, "post", context);
}

export async function renderPostPage(c: Ctx, slug: string): Promise<Response> {
  const bundle = await siteBundle(c.env);
  // The cache lookup happens before any content query: a HIT must not touch D1.
  const response = await cachedResponse(c, bundle, async () => {
    const post = await getPostBySlug(c.env, "post", slug);
    if (!post) return renderNotFound(c);
    return buildPostResponse(c, post);
  });
  // A cached page still counts as a visit (path-level only: the post id is
  // unknown on a HIT, and keeping this to one write protects the D1 quota).
  if (response.headers.get("x-edgepress-cache") === "HIT") {
    track(c, new URL(c.req.url).pathname);
  }
  return response;
}

async function buildPageResponse(
  c: Ctx,
  page: PostRecord,
  options: { preview?: boolean } = {},
): Promise<Response> {
  const origin = new URL(c.req.url).origin;
  const { theme } = await siteBundle(c.env);
  const publicUrl = `/${page.slug}`;
  const canonical = page.canonical_url || publicUrl;
  const base = await baseContext(c, {
    origin,
    path: options.preview ? c.req.path : publicUrl,
    canonicalPath: canonical,
    title: page.seo_title || page.title,
    description: page.seo_description || page.excerpt,
    type: "page",
    ogImage: page.og_image || page.cover_image,
    robots: options.preview ? "noindex, nofollow" : undefined,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: page.title,
      description: page.excerpt,
      dateModified: page.updated_at,
    },
  });
  const context = {
    ...base.context,
    page: { ...page, url: publicUrl },
    bodyClass: options.preview ? "page-detail preview" : "page-detail",
  };
  if (!options.preview) track(c, publicUrl);
  return render(theme, "page", context);
}

export async function renderStandalonePage(c: Ctx, slug: string): Promise<Response> {
  const bundle = await siteBundle(c.env);
  const response = await cachedResponse(c, bundle, async () => {
    const page = await getPostBySlug(c.env, "page", slug);
    if (!page) return renderNotFound(c);
    return buildPageResponse(c, page);
  });
  if (response.headers.get("x-edgepress-cache") === "HIT") {
    track(c, new URL(c.req.url).pathname);
  }
  return response;
}

/** Authenticated full-theme preview for drafts, scheduled and published content. */
export async function renderContentPreview(c: Ctx, id: number, preloaded?: PostRecord | null): Promise<Response> {
  const post = preloaded ?? (await getPostAdmin(c.env, id));
  if (!post) return renderNotFound(c);
  return post.type === "page" ? buildPageResponse(c, post, { preview: true }) : buildPostResponse(c, post, { preview: true });
}

/** Month labels are pure functions of the month key; avoid re-formatting per row. */
const monthLabels = new Map<string, string>();
/** One formatter for all month labels: constructing it per month was ~200µs each. */
const MONTH_FORMATTER = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});

function monthLabel(month: string): string {
  const cached = monthLabels.get(month);
  if (cached) return cached;
  const label = MONTH_FORMATTER.format(new Date(`${month}-01T00:00:00Z`));
  if (monthLabels.size > 240) monthLabels.clear();
  monthLabels.set(month, label);
  return label;
}

export async function renderArchivePage(c: Ctx): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  track(c, "/archive");
  return cachedResponse(c, bundle, async () => {
    const rows = await all<{ title: string; slug: string; published_at: string; reading_time: number }>(
      env.DB,
      `SELECT title, slug, published_at, reading_time FROM posts
       WHERE type = 'post' AND status = 'published' AND published_at IS NOT NULL
       ORDER BY published_at DESC LIMIT 500`,
    );
    const groups = new Map<string, { label: string; posts: Record<string, unknown>[] }>();
    for (const row of rows) {
      const month = row.published_at.slice(0, 7);
      const group = groups.get(month) ?? { label: monthLabel(month), posts: [] };
      group.posts.push({ ...row, url: postUrl(settings, { type: "post", slug: row.slug }) });
      groups.set(month, group);
    }
    const base = await baseContext(c, {
      origin,
      path: "/archive",
      title: "文章归档",
      description: `按时间浏览 ${settings.site_title} 的全部文章。`,
    });
    return render(bundle.theme, "archive", {
      ...base.context,
      archive: [...groups.entries()].map(([month, group]) => ({ month, ...group })),
      page_title: "文章归档",
      page_description: "按时间回顾发布过的全部文章。",
    });
  });
}

export async function renderCategoryPage(c: Ctx, slug: string): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  track(c, `/category/${slug}`);
  return cachedResponse(c, bundle, async () => {
    const category = await getCategoryBySlug(env, slug);
    if (!category) return renderNotFound(c);
    const page = normalizePage(c.req.query("page"));
    const latest = await listPublished(env, { page, perPage: settings.posts_per_page, categorySlug: slug });
    if (page > latest.totalPages) return renderNotFound(c);
    const base = await baseContext(c, {
      origin,
      path: `/category/${slug}`,
      title: `${category.name} · 分类`,
      description: category.description || `浏览分类 ${category.name} 下的文章。`,
    });
    return render(bundle.theme, "category", {
      ...base.context,
      category,
      posts: withUrls(settings, latest.items),
      pagination: buildPagination(`/category/${encodeURIComponent(slug)}`, page, latest.totalPages),
    });
  });
}

export async function renderTagPage(c: Ctx, slug: string): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  track(c, `/tag/${slug}`);
  return cachedResponse(c, bundle, async () => {
    const tag = await getTagBySlug(env, slug);
    if (!tag) return renderNotFound(c);
    const page = normalizePage(c.req.query("page"));
    const latest = await listPublished(env, { page, perPage: settings.posts_per_page, tagSlug: slug });
    if (page > latest.totalPages) return renderNotFound(c);
    const base = await baseContext(c, {
      origin,
      path: `/tag/${slug}`,
      title: `#${tag.name} · 标签`,
      description: tag.description || `带有标签 ${tag.name} 的文章。`,
    });
    return render(bundle.theme, "tag", {
      ...base.context,
      tag,
      posts: withUrls(settings, latest.items),
      pagination: buildPagination(`/tag/${encodeURIComponent(slug)}`, page, latest.totalPages),
    });
  });
}

export async function renderSearchPage(c: Ctx): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  const page = normalizePage(c.req.query("page"));
  track(c, "/search");
  // Search is expensive (FTS + LIKE fallback), so it is cached as well; the
  // query string is part of the cache key. Very long/odd queries bypass the
  // cache so random strings cannot fill the edge cache.
  const cacheable = q.length <= 48;
  const search = async () => {
    const results = q ? await searchPublished(env, q, page, 10) : { items: [], page: 1, perPage: 10, total: 0, totalPages: 1 };
    const base = await baseContext(c, {
      origin,
      path: "/search",
      title: q ? `搜索：${q}` : "搜索",
      description: `在 ${settings.site_title} 中搜索文章。`,
      noindex: true,
    });
    return render(bundle.theme, "search", {
      ...base.context,
      q,
      results: withUrls(settings, results.items),
      search_count: results.total,
      posts: withUrls(settings, results.items),
      pagination: buildPagination("/search", page, results.totalPages, q ? `q=${encodeURIComponent(q)}` : ""),
    });
  };
  if (!cacheable || !settings.cache_enabled) return search();
  return withEdgeCache(c, `${settings.content_version}-${bundle.theme.version}`, 120, search);
}

export async function renderCategoriesIndex(c: Ctx): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  track(c, "/categories");
  return cachedResponse(c, bundle, async () => {
    const base = await baseContext(c, {
      origin,
      path: "/categories",
      title: "全部分类",
      description: `${settings.site_title} 的全部分类。`,
    });
    return render(bundle.theme, "categories", {
      ...base.context,
      categories: bundle.categories,
      category_index: bundle.categories,
      page_title: "全部分类",
      page_description: "按主题浏览全部文章。",
    });
  });
}

export async function renderTagsIndex(c: Ctx): Promise<Response> {
  const env = c.env;
  const origin = new URL(c.req.url).origin;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  track(c, "/tags");
  return cachedResponse(c, bundle, async () => {
    const base = await baseContext(c, {
      origin,
      path: "/tags",
      title: "全部标签",
      description: `${settings.site_title} 的全部标签。`,
    });
    return render(bundle.theme, "tags", {
      ...base.context,
      tags: bundle.tags,
      tag_index: bundle.tags,
      page_title: "全部标签",
      page_description: "从一个关键词出发。",
    });
  });
}

export async function renderNotFound(c: Ctx): Promise<Response> {
  const origin = new URL(c.req.url).origin;
  const { settings, theme } = await siteBundle(c.env);
  const path = new URL(c.req.url).pathname;
  const build = async () => {
    const base = await baseContext(c, {
      origin,
      path,
      title: "页面不存在",
      description: "你访问的页面不存在。",
      robots: "noindex, follow",
    });
    return render(theme, "404", { ...base.context, bodyClass: "not-found" }, 404);
  };
  // Stale links and scanner probes hit this on every request; cache the
  // negative result for a few minutes (admin paths stay uncached). Probe paths
  // are answered without caching so scanner traffic cannot fill the edge cache
  // with one entry per guessed URL.
  const isProbe = path.split("/").filter(Boolean).some((segment) => isProbePath(segment));
  if (c.req.method !== "GET" || !settings.cache_enabled || path.startsWith("/admin") || isProbe) {
    return build();
  }
  return withEdgeCache(c, `${settings.content_version}-404`, 180, build, { statuses: [404] });
}

/* ---------------------------- feed / assets ---------------------------- */

export async function renderThemeCss(c: Ctx): Promise<Response> {
  const { theme } = await siteBundle(c.env);
  // `theme.styleUrl` carries `?v=<theme version + config hash>`, so the URL
  // changes whenever the CSS could change: it is safe to cache for a year
  // (browser and edge) and skip revalidation entirely.
  const ONE_YEAR = 31_536_000;
  return withEdgeCache(
    c,
    `${theme.pkg.id}-${theme.version}-${theme.styleUrl}`,
    ONE_YEAR,
    async () => {
      const body = `${theme.css}\n${theme.vars}\n${themeSpecificExtra(theme)}`;
      return new Response(body, {
        headers: {
          "content-type": "text/css; charset=utf-8",
          "cache-control": `public, max-age=${ONE_YEAR}, immutable`,
          "x-edgepress-theme": theme.pkg.id,
        },
      });
    },
    { browserMaxAge: ONE_YEAR, immutable: true },
  );
}

function themeSpecificExtra(theme: ThemeRuntime): string {
  if (theme.pkg.id !== "paper") return "";
  const config = theme.config as ThemeConfig;
  // Never interpolate unvalidated theme values into CSS (injection guard).
  const accent = String(config.accentColor ?? "#b45309");
  const safeAccent = /^#[0-9a-f]{3,8}$/i.test(accent) ? accent : "#b45309";
  return `:root{--p-accent:${safeAccent}}`;
}

export async function renderRss(c: Ctx): Promise<Response> {
  const env = c.env;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  const origin = new URL(c.req.url).origin;
  const siteUrl = (settings.site_url || origin).replace(/\/$/, "");
  return withEdgeCache(c, `${settings.content_version}-rss`, 600, async () => {
    const latest = await listPublished(env, { page: 1, perPage: 20 });
    const items = latest.items
      .map((post) => {
        const url = absoluteUrl(siteUrl, postUrl(settings, post));
        return `<item>
  <title>${escapeHtml(post.title)}</title>
  <link>${escapeHtml(url)}</link>
  <guid isPermaLink="true">${escapeHtml(url)}</guid>
  <pubDate>${new Date(post.published_at ?? post.created_at).toUTCString()}</pubDate>
  <description>${escapeHtml(post.excerpt)}</description>
  ${(post.tags ?? []).map((tag) => `<category>${escapeHtml(tag.name)}</category>`).join("")}
</item>`;
      })
      .join("\n");
    // Derived from content instead of "now" so the feed stays cacheable.
    const lastBuild = latest.items[0]?.updated_at ?? latest.items[0]?.published_at ?? new Date(0).toISOString();
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${escapeHtml(settings.site_title)}</title>
  <link>${escapeHtml(siteUrl)}</link>
  <description>${escapeHtml(settings.site_description)}</description>
  <language>${escapeHtml(settings.language)}</language>
  <lastBuildDate>${new Date(lastBuild).toUTCString()}</lastBuildDate>
  <atom:link href="${escapeHtml(`${siteUrl}/rss.xml`)}" rel="self" type="application/rss+xml"/>
  ${items}
</channel>
</rss>`;
    return new Response(xml, {
      headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=600" },
    });
  }, { browserMaxAge: 600 });
}

export async function renderSitemap(c: Ctx): Promise<Response> {
  const env = c.env;
  const bundle = await siteBundle(env);
  const settings = bundle.settings;
  const origin = new URL(c.req.url).origin;
  const siteUrl = (settings.site_url || origin).replace(/\/$/, "");
  return withEdgeCache(c, `${settings.content_version}-sitemap`, 600, async () => {
    const posts = await all<{ type: string; slug: string; updated_at: string; published_at: string }>(
      env.DB,
      "SELECT type, slug, updated_at, published_at FROM posts WHERE status = 'published' AND type IN ('post','page') ORDER BY published_at DESC LIMIT 5000",
    );
    const newest = posts.reduce(
      (latest, post) => (post.updated_at && post.updated_at > latest ? post.updated_at : latest),
      "",
    );
    const lastmod = newest || new Date(0).toISOString();
    const urls = [
      { loc: `${siteUrl}/`, lastmod },
      { loc: `${siteUrl}/archive`, lastmod },
      { loc: `${siteUrl}/categories`, lastmod },
      { loc: `${siteUrl}/tags`, lastmod },
      ...posts.map((post) => ({
        loc: absoluteUrl(siteUrl, postUrl(settings, post)),
        lastmod: post.updated_at ?? post.published_at ?? lastmod,
      })),
      ...bundle.categories.map((category) => ({ loc: `${siteUrl}/category/${category.slug}`, lastmod })),
      ...bundle.tags.map((tag) => ({ loc: `${siteUrl}/tag/${tag.slug}`, lastmod })),
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map((entry) => `  <url><loc>${escapeHtml(entry.loc)}</loc><lastmod>${isoLastmod(entry.lastmod)}</lastmod></url>`)
  .join("\n")}
</urlset>`;
    return new Response(xml, {
      headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=600" },
    });
  }, { browserMaxAge: 600 });
}

export async function renderRobots(c: Ctx): Promise<Response> {
  const { settings } = await siteBundle(c.env);
  const origin = new URL(c.req.url).origin;
  const siteUrl = (settings.site_url || origin).replace(/\/$/, "");
  const body = `User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/

Sitemap: ${siteUrl}/sitemap.xml
`;
  return withEdgeCache(
    c,
    `${settings.content_version}-robots`,
    600,
    async () =>
      new Response(body, {
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=600" },
      }),
    { browserMaxAge: 600 },
  );
}

/** The SPA shell only changes on deploy, so an isolate-level copy is safe. */
let adminShell: { body: string; at: number } | null = null;
const ADMIN_SHELL_TTL = 60_000;

export async function serveAdminApp(c: Ctx): Promise<Response> {
  const url = new URL(c.req.url);
  try {
    const now = Date.now();
    if (!adminShell || now - adminShell.at > ADMIN_SHELL_TTL) {
      const assetUrl = new URL("/admin/index.html", url.origin);
      const response = await c.env.ASSETS.fetch(new Request(assetUrl.toString(), { method: "GET" }));
      if (!response.ok) throw new Error("admin bundle missing");
      adminShell = { body: await response.text(), at: now };
    }
    return new Response(adminShell.body, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-cache",
      },
    });
  } catch {
    return new Response(
      `<!doctype html><html><head><meta charset="utf-8"><title>EdgePress Admin</title></head>
       <body style="font-family:system-ui;padding:40px;max-width:640px;margin:auto">
       <h1>后台尚未构建</h1><p>请在 Cloudflare 构建流程中执行 <code>npm run build</code>，或将构建产物 <code>dist/admin</code> 上传。</p>
       <p><a href="/">返回站点</a></p></body></html>`,
      { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }
}
