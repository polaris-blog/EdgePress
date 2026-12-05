import type { Env } from "../types";
import { getSettings, initializeSettings, saveSettings } from "../repositories/settings";
import { countUsers, createFirstAdmin } from "../repositories/users";
import { ensureSchema, getMigrationStatus } from "./migrations";
import { seedThemes } from "../repositories/themes";
import { seedPlugins, logPlugin } from "../repositories/plugins";
import { runHook } from "../plugins/runtime";
import { all, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { addAuditLog } from "../repositories/stats";
import { renderMarkdown } from "../lib/html";
import { DEFAULT_THEME } from "../theme/builtin";

export interface SetupStatus {
  initialized: boolean;
  schema: Awaited<ReturnType<typeof getMigrationStatus>>;
  database: { ok: boolean; latencyMs: number; error?: string };
  kv: { bound: boolean };
  r2: { bound: boolean };
  pluginRuntime: { engine: "quickjs"; available: boolean };
  adminCount: number;
  siteUrl: string;
  edgepressVersion: string;
}

export const EDGEPRESS_VERSION = "1.0.0";

let initCache: { value: boolean; at: number } | null = null;

export async function isInitialized(env: Env): Promise<boolean> {
  // Per-isolate flag: keeps the first-run gate from querying D1 on every hit.
  // Install/clearInitCache() update it explicitly, so it can stay coarse.
  if (initCache && Date.now() - initCache.at < 60_000) return initCache.value;
  try {
    const settings = await getSettings(env);
    let initialized = settings.site_initialized === true;
    if (!initialized) initialized = (await countUsers(env)) > 0;
    initCache = { value: initialized, at: Date.now() };
    return initialized;
  } catch {
    return false;
  }
}

export function clearInitCache() {
  initCache = null;
}

export async function getSetupStatus(env: Env, origin: string): Promise<SetupStatus> {
  const started = Date.now();
  let databaseOk = false;
  let databaseError: string | undefined;
  try {
    await env.DB.prepare("SELECT 1").first();
    databaseOk = true;
  } catch (error) {
    databaseError = error instanceof Error ? error.message : String(error);
  }
  if (databaseOk) {
    try {
      await ensureSchema(env);
    } catch (error) {
      databaseError = error instanceof Error ? error.message : String(error);
      databaseOk = false;
    }
  }
  const schema = databaseOk
    ? await getMigrationStatus(env)
    : { schemaExists: false, applied: [], pending: [], error: databaseError };
  const adminCount = databaseOk ? await countUsers(env).catch(() => 0) : 0;
  const settings = databaseOk ? await getSettings(env, false).catch(() => null) : null;
  return {
    initialized: Boolean(settings?.site_initialized) || adminCount > 0,
    schema,
    database: { ok: databaseOk, latencyMs: Date.now() - started, error: databaseError },
    kv: { bound: Boolean(env.CACHE) },
    r2: { bound: Boolean(env.STORAGE) },
    pluginRuntime: { engine: "quickjs", available: true },
    adminCount,
    siteUrl: settings?.site_url || env.SITE_URL || origin,
    edgepressVersion: EDGEPRESS_VERSION,
  };
}

export interface InstallInput {
  adminUsername: string;
  adminEmail: string;
  adminPassword: string;
  siteTitle: string;
  siteDescription: string;
  siteUrl: string;
  themeId: string;
  language: string;
  timezone: string;
  seedContent: boolean;
}

export async function installSite(env: Env, input: InstallInput): Promise<{ userId: number }> {
  await ensureSchema(env);
  const status = await getSetupStatus(env, input.siteUrl);
  if (status.initialized) {
    throw new Error("站点已经初始化，初始化入口已锁定。");
  }
  if (await countUsers(env)) {
    throw new Error("已存在管理员账户，不能重复初始化。");
  }

  const createdId = await createFirstAdmin(env, {
    username: input.adminUsername,
    email: input.adminEmail,
    password: input.adminPassword,
    displayName: input.adminUsername,
  });
  if (!createdId) throw new Error("已存在管理员账户，不能重复初始化。");
  const userId = createdId;

  await initializeSettings(env);
  await saveSettings(env, {
    site_initialized: true,
    site_title: input.siteTitle,
    site_description: input.siteDescription,
    site_url: input.siteUrl.replace(/\/$/, ""),
    language: input.language,
    timezone: input.timezone,
    active_theme: input.themeId || DEFAULT_THEME.id,
    content_version: "1",
  });

  await seedThemes(env);
  await seedPlugins(env);

  if (input.themeId && input.themeId !== DEFAULT_THEME.id) {
    await run(env.DB, "UPDATE themes SET status = 'inactive'");
    await run(env.DB, "UPDATE themes SET status = 'active' WHERE id = ?", input.themeId);
  } else {
    await run(env.DB, "UPDATE themes SET status = 'inactive' WHERE id <> ?", DEFAULT_THEME.id);
    await run(env.DB, "UPDATE themes SET status = 'active' WHERE id = ?", DEFAULT_THEME.id);
  }

  if (input.seedContent) {
    await seedSampleContent(env, userId);
  } else {
    await run(
      env.DB,
      `INSERT OR IGNORE INTO categories (name, slug, description, sort_order, created_at) VALUES ('随笔', 'essays', '日常记录与随想。', 10, ?)`,
      nowIso(),
    );
  }

  await addAuditLog(env, {
    action: "system.initialized",
    targetType: "site",
    targetId: input.siteTitle,
    detail: "通过浏览器初始化向导完成安装",
  });
  await runHook(env, "system.initialized", { user: { id: userId, role: "super_admin" } });
  await logPlugin(env, "system", "info", `站点 ${input.siteTitle} 初始化完成`);
  initCache = { value: true, at: Date.now() };
  return { userId };
}

async function seedSampleContent(env: Env, userId: number): Promise<void> {
  const timestamp = nowIso();
  const categories = [
    { name: "工程实践", slug: "engineering", description: "Cloudflare、Workers 与边缘计算实践。" },
    { name: "产品设计", slug: "product", description: "产品思考与交互设计。" },
    { name: "随笔", slug: "essays", description: "日常记录与随想。" },
  ];
  for (const [index, category] of categories.entries()) {
    await run(
      env.DB,
      "INSERT OR IGNORE INTO categories (name, slug, description, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
      category.name,
      category.slug,
      category.description,
      index * 10,
      timestamp,
    );
  }
  const categoryRows = await all<{ id: number; slug: string }>(env.DB, "SELECT id, slug FROM categories");
  const categoryId = (slug: string) => categoryRows.find((row) => row.slug === slug)?.id ?? null;

  const posts: {
    title: string;
    slug: string;
    category: string;
    excerpt: string;
    markdown: string;
    featured: number;
    daysAgo: number;
    tags: string[];
  }[] = [
    {
      title: "为什么把博客放到 Cloudflare 边缘网络",
      slug: "why-edge-blog",
      category: "engineering",
      excerpt: "没有服务器、没有数据库运维，也没有部署脚本：一次 Fork 与几次 Dashboard 点击，就能得到一个完整的动态博客。",
      featured: 1,
      daysAgo: 2,
      tags: ["Cloudflare", "Workers", "边缘计算"],
      markdown: `## 边缘优先的博客

传统博客依赖一台长期运行的服务器。EdgePress 换了一种思路：把渲染、鉴权、缓存和存储全部交给 Cloudflare 的边缘网络。

> 目标不是把 PHP 博客搬到 Workers，而是重新思考“动态博客”在 Serverless 时代应该是什么样子。

### 请求路径

一个页面请求会经过：

1. **Workers** 执行 Hono 路由与权限校验。
2. **D1** 查询文章、评论与设置。
3. **KV** 命中热点配置缓存。
4. **Cache API** 返回已渲染的 HTML。

\`\`\`ts
app.get("/post/:slug", async (c) => {
  const post = await getPostBySlug(c.env, "post", c.req.param("slug"));
  if (!post) return renderNotFound(c);
  return c.html(renderThemeTemplate(theme, "post", { post }));
});
\`\`\`

### 部署只需要浏览器

| 步骤 | 位置 | 是否需要终端 |
| --- | --- | --- |
| Fork 仓库 | GitHub | 否 |
| 连接仓库 | Cloudflare Dashboard | 否 |
| 绑定 D1 / KV | Cloudflare Dashboard | 否 |
| 创建管理员 | 浏览器向导 | 否 |

这套流程的代价是必须接受平台约束：CPU 时间、请求体大小、KV 最终一致性，以及 Workers 不支持动态执行任意 JavaScript。

### 结论

如果目标读者是中小型博客，边缘原生架构带来的收益（免运维、全球延迟、按量计费）远大于限制。`,
    },
    {
      title: "在 Workers 上实现一个安全的模板引擎",
      slug: "safe-template-engine-on-workers",
      category: "engineering",
      excerpt: "主题系统需要模板继承、条件、循环与自动转义，但 Workers 禁止 eval。于是我们写了一个小型解释器。",
      featured: 1,
      daysAgo: 6,
      tags: ["TypeScript", "模板引擎", "安全"],
      markdown: `## 为什么不用现成的模板引擎

大多数 Node.js 模板引擎依赖 \`eval\` 或 \`new Function\`，这在 Workers Runtime 中不可用。EdgePress 选择实现一个**解释执行**的小型 Liquid 风格引擎。

### 支持的能力

- 变量输出与自动 HTML 转义
- \`if / elif / else\`
- \`for\` 循环与 \`loop.index\`
- \`include\`、\`extends\`、\`block\`
- 过滤器：\`date\`、\`truncate\`、\`default\`、\`safe\`

\`\`\`html
{% extends "templates/layout.html" %}
{% block content %}
  <h1>{{ post.title }}</h1>
  {{{ post.content_html }}}
{% endblock %}
\`\`\`

### 安全边界

模板上下文只包含显式传入的数据，模板无法访问 \`env\`、数据库连接或 Secrets。所有 Markdown 在保存时经过 sanitize-html 清洗，正文以外一律转义。

> 渲染不可信模板时，限制比能力更重要。`,
    },
    {
      title: "EdgePress 的后台设计：把 Cloudflare Dashboard 搬到博客里",
      slug: "dashboard-design-notes",
      category: "product",
      excerpt: "后台不是表单的集合，而是一套一致的工作流。我们使用 Kumo 组件与语义化 Token 构建它。",
      featured: 1,
      daysAgo: 10,
      tags: ["设计系统", "Kumo", "React"],
      markdown: `## 设计目标

后台的参考不是常见的 Admin Template，而是 Cloudflare Dashboard：紧凑的侧边栏、克制的卡片、清晰的层级和大量可扫描的表格。

### 组件选择

- **Sidebar**：主导航与分组
- **Table**：文章、评论、媒体列表
- **Dialog / DropdownMenu**：创建与行内操作
- **Toasty**：操作反馈
- **Field / Input / Select**：统一表单体验

### 暗色模式

暗色模式通过 \`data-mode="dark"\` 切换，而不是散落的 \`dark:\` 工具类。这样 Sidebar、Dialog、Table 与 Toast 的层级关系才能保持一致。

### 不做的事

- 不用渐变大卡片堆满首页
- 不用假数据填充统计
- 不为未绑定的 R2 制造“上传成功”假象

真实数据、真实状态，是后台可信度的基础。`,
    },
    {
      title: "D1 迁移实践：让用户在浏览器里完成数据库初始化",
      slug: "d1-migrations-in-browser",
      category: "engineering",
      excerpt: "没有 wrangler、没有本地 Node.js，数据库结构也必须能够初始化。版本化迁移可以在 Worker 内部幂等执行。",
      featured: 0,
      daysAgo: 16,
      tags: ["D1", "数据库", "迁移"],
      markdown: `## 约束

部署流程不允许用户执行任何本地命令，因此迁移必须在 Worker 请求中完成。

### 幂等设计

\`\`\`sql
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT NOT NULL
);
\`\`\`

每个迁移记录在 \`_edgepress_migrations\` 中，Worker 只执行尚未应用的版本。由于全部 DDL 使用 \`IF NOT EXISTS\`，即使并发执行也不会破坏结构。

### 初始化向导检查项

1. D1 绑定是否存在
2. Schema 是否完整
3. 迁移版本是否落后
4. KV / R2 是否绑定
5. 是否已经存在管理员

初始化完成后写入 \`site_initialized\`，锁定入口，避免被重复安装。`,
    },
    {
      title: "在边缘网络写字的日常",
      slug: "writing-on-the-edge",
      category: "essays",
      excerpt: "工具应该退到内容之后。打开后台、写 Markdown、发布，然后忘记基础设施的存在。",
      featured: 0,
      daysAgo: 24,
      tags: ["随笔", "写作"],
      markdown: `## 安静的工具

好的写作工具不会打断思路。它不需要启动服务、不需要等待构建，也不需要记住一串命令。

### 一个小习惯

我习惯先把文章写成草稿，隔一天再读一遍。很多当时觉得重要的段落，第二天会显得多余。

> 写作是删减的艺术，发布只是最后一刀。

EdgePress 的自动保存和版本记录让这个过程更安心：每一次修改都有迹可循，不必担心误删。`,
    },
    {
      title: "关于",
      slug: "about",
      category: "essays",
      excerpt: "关于这个博客与 EdgePress。",
      featured: 0,
      daysAgo: 30,
      tags: [],
      markdown: `## 关于本站

这是一个使用 **EdgePress** 搭建的示例博客，运行在 Cloudflare Workers 上。

- 前台：服务端渲染的主题模板
- 后台：React + Cloudflare Kumo
- 数据：D1 + KV，可选 R2 媒体存储

你可以在后台修改这篇文章，或者删除示例内容开始自己的写作。`,
    },
  ];

  for (const item of posts) {
    const isPage = item.slug === "about";
    const rendered = renderMarkdown(item.markdown);
    const publishedAt = new Date(Date.now() - item.daysAgo * 86_400_000).toISOString();
    const result = await run(
      env.DB,
      `INSERT OR IGNORE INTO posts (type, title, slug, content_md, content_html, excerpt, cover_image, status, author_id,
        category_id, template, featured, allow_comments, views, reading_time, published_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, '', 'published', ?, ?, 'page', ?, 1, ?, ?, ?, ?, ?)`,
      isPage ? "page" : "post",
      item.title,
      item.slug,
      item.markdown,
      rendered.html,
      item.excerpt,
      userId,
      isPage ? null : categoryId(item.category),
      item.featured,
      item.daysAgo * 3 + 12,
      rendered.readingTime,
      publishedAt,
      publishedAt,
      publishedAt,
    );
    const postId = Number(result.meta.last_row_id ?? 0);
    if (!postId) continue;
    const tagNames: string[] = [];
    for (const tagName of item.tags) {
      const slug = tagName.toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, "-").replace(/^-|-$/g, "") || `tag-${postId}`;
      let tag = await all<{ id: number; name: string }>(env.DB, "SELECT id, name FROM tags WHERE slug = ?", slug);
      if (!tag.length) {
        const inserted = await run(env.DB, "INSERT INTO tags (name, slug, description, created_at) VALUES (?, ?, '', ?)", tagName, slug, timestamp);
        await run(env.DB, "INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)", postId, Number(inserted.meta.last_row_id ?? 0));
      } else {
        await run(env.DB, "INSERT OR IGNORE INTO post_tags (post_id, tag_id) VALUES (?, ?)", postId, tag[0].id);
      }
      tagNames.push(tagName);
    }
    await run(
      env.DB,
      "INSERT INTO posts_fts (rowid, title, content, excerpt, tags) VALUES (?, ?, ?, ?, ?)",
      postId,
      item.title,
      item.markdown,
      item.excerpt,
      tagNames.join(" "),
    );
    if (!isPage) {
      await run(
        env.DB,
        "INSERT INTO comments (post_id, parent_id, author_name, author_email, author_url, content, is_admin, status, ip, user_agent, created_at, updated_at) VALUES (?, NULL, '林间', '', '', '内容很实用，已经按照步骤在自己的账号上跑通了。', 0, 'approved', '', '', ?, ?)",
        postId,
        timestamp,
        timestamp,
      );
    }
  }

  const settings = await getSettings(env, false);
  await saveSettings(env, { content_version: String(Number(settings.content_version || 1) + 1) });
}

export async function getSiteTotals(env: Env): Promise<{ posts: number; categories: number; views: number }> {
  // One round-trip instead of three separate COUNT queries.
  const row = await first<{ posts: number; categories: number; views: number }>(
    env.DB,
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE type = 'post' AND status = 'published') AS posts,
       (SELECT COUNT(*) FROM categories) AS categories,
       (SELECT COALESCE(SUM(views), 0) FROM posts WHERE type = 'post') AS views`,
  );
  return { posts: row?.posts ?? 0, categories: row?.categories ?? 0, views: row?.views ?? 0 };
}
