# 插件开发（QuickJS）

EdgePress 的插件系统只保留 **QuickJS** 一种动态运行时。

插件源码保存在 D1，在 QuickJS Wasm 沙箱中执行。后台可以安装、编辑、启用、停用插件，**不需要重新部署 Worker**，也不需要单独部署插件 Worker 或绑定 Service Binding。

---

## 运行方式

插件按能力使用两套引擎，对插件作者透明：

| 引擎 | 使用条件 | 特点 |
|---|---|---|
| `sync`（`@cf-wasm/quickjs`） | 未声明 `net:` 权限的插件、清单解析 | 快速路径，无额外 Wasm，同步沙箱 |
| `asyncify`（`quickjs-emscripten` asyncify） | 清单声明了 `net:` 权限的插件 | 支持宿主异步函数，体积更大、执行约慢 40% |

- 每次 Hook/Filter 执行都会创建一个独立 QuickJS runtime/context，执行完立即释放。
- 插件之间不共享全局状态；同一插件这次执行写入的变量，不会保留到下一次。
- Asyncify 每个 Wasm 模块只有一个挂起栈，因此同一 isolate 内的联网插件执行被**串行化**，不会互相踩踏。
- 插件代码必须**同步调用** `ctx.fetch`：它在 QuickJS 内同步返回结果（内部由 asyncify 挂起宿主），**不要**使用 `async/await` 或返回 Promise，否则会被拒绝执行。
- 插件不能访问 `env`、D1、KV、R2、Secrets 或文件系统；声明 `net:` 权限后可用 `ctx.fetch` 访问任意 http/https 地址（不限制域名）。

---

## 插件源码格式

插件源码必须调用 `plugin({...})` 完成注册，并自行声明元数据：

```js
plugin({
  id: "my-plugin",
  name: "My Plugin",
  version: "1.0.0",
  description: "一句话说明插件用途。",
  author: "Your Name",
  permissions: ["posts.read"],
  hooks: {
    "post.published": (ctx, payload) => {
      ctx.log("文章已发布：" + payload.post.title);
    }
  },
  filters: {
    "head.afterRender": (ctx, html, payload) => {
      return html + '\n<meta name="my-plugin" content="1">';
    }
  }
});
```

### 元数据

| 字段 | 要求 |
|---|---|
| `id` | 2–40 位小写字母、数字、`-`、`_`，全局唯一 |
| `name` | 建议不超过 80 字符 |
| `version` | 字符串，例如 `1.0.0` |
| `description` | 可选，最多 300 字符 |
| `author` | 可选，最多 80 字符 |
| `permissions` | 字符串数组，最多 20 项；`net:*`（联网）、`store`、`cache`、`content.read` 会启用对应 API 与 asyncify 引擎 |
| `hooks` | 必须来自下方支持列表，不能写错 |
| `filters` | 必须来自下方支持列表，不能写错 |

源码中可以写普通变量、函数和循环。`plugin()` 只用于注册，不要在其中执行异步操作。

---

## 可用 API

### `ctx.log(message)`

写入 `plugin_logs`，级别为 `info`。

### `ctx.warn(message)` / `ctx.error(message)`

分别写入 `warn` / `error` 日志；`error` 会同时更新插件的 `lastError`。

### `ctx.config`

后台“插件配置”保存的 JSON 对象。例如配置为：

```json
{ "label": "站点公告", "enabled": true }
```

插件中直接读取：

```js
"head.afterRender": (ctx, html) => {
  if (!ctx.config.enabled) return html;
  return html + '<meta name="notice" content="' + ctx.config.label + '">';
}
```

### `ctx.fetch(url, init?)`（需声明 `net:`）

插件的出站网络入口。先在清单声明 `permissions: ["net:*"]`（或 `net:api.example.com`），此时可访问任意 `http/https` 地址，值本身不限定域名。未声明却在源码调用 `ctx.fetch` 会直接返回错误，不启动沙箱。

它在 QuickJS 中**同步**返回结果对象，**不要写 `await`**：

```js
plugin({
  id: "webhook-demo",
  name: "Webhook Demo",
  version: "1.0.0",
  permissions: ["net:*"],
  hooks: {
    "post.published": (ctx, payload) => {
      const res = ctx.fetch("https://api.example.com/hook", {
        method: "POST",
        headers: { "x-site": "edgepress" },
        body: { slug: payload.post.slug, title: payload.post.title }
      });
      if (!res.ok) {
        ctx.warn("webhook 返回 " + res.status);
        return;
      }
      ctx.log("webhook 已发送：" + res.status);
    }
  }
});
```

参数：

- `url`：任意 `http/https` 地址；`file:`、`ftp:` 等协议会被拒绝。
- `init.method`：任意合法 HTTP 方法，默认 `GET`（`GET`/`HEAD` 不发送请求体）。
- `init.body`：字符串或对象；对象按 JSON 发送。
- `init.headers`：对象，会原样传给 `fetch`（`host`、`content-length` 这类由运行时管理的头会被忽略）。

返回对象：

| 字段 | 内容 |
|---|---|
| `status` | HTTP 状态码 |
| `ok` | `2xx` 为 `true` |
| `url` | 最终 URL（重定向后） |
| `text` | 响应正文 |
| `json` | `content-type` 含 json 时的解析结果，否则 `null` |
| `headers` | 响应头（小写键名） |
| `truncated` | 响应是否超过大小上限被截断 |

为了不让一次插件调用拖垮 Worker，只保留以下技术性上限（不是域名白名单）：

- 单次执行最多 20 个请求，单个请求 30 秒超时，执行总时长 30 秒；
- 请求体 ≤ 1MB，响应 ≤ 5MB（超出截断并置 `truncated: true`），`json` 解析上限 1MB；
- 重定向最多 5 跳；
- 同一次执行内，方法/URL/请求头/请求体完全相同的调用复用同一个响应，只计一次预算。

> 插件会被视为管理员信任的代码：`ctx.fetch` 可以访问内网、私网与站点自身域名。
> 如果你需要更严格的边界，应在部署平台侧用网络策略或防火墙限制 Worker 的出站访问。
> 出站日志只记录主机与路径，查询字符串不会写入日志。

### `ctx.store`（需 `store` 权限）

每个插件独立的键值存储（D1 表 `plugin_state`），适合保存同步游标、去重集合、上次执行时间等小状态。

| 方法 | 返回 |
|---|---|
| `ctx.store.get(key)` | 值，不存在时 `null` |
| `ctx.store.set(key, value)` | `true` |
| `ctx.store.delete(key)` | `true` / `false` |
| `ctx.store.keys()` | 当前所有键 |

限制：key ≤ 120 字符（仅字母、数字与 `. _ : -`），值 ≤ 64KB 且必须可 JSON 序列化，每插件 ≤ 200 个键；插件卸载时整表清除。

```js
plugin({
  id: "sync-demo",
  name: "Sync Demo",
  version: "1.0.0",
  permissions: ["store"],
  hooks: {
    "post.published": (ctx, payload) => {
      const last = ctx.store.get("last-slug");
      ctx.store.set("last-slug", payload.post.slug);
      ctx.log("上一篇：" + last);
    }
  }
});
```

### `ctx.cache`（需 `cache` 权限）

带 TTL 的缓存，优先使用 KV（`CACHE` 绑定），未绑定 KV 时退化为 isolate 内存，适合缓存外部 API 结果。

| 方法 | 说明 |
|---|---|
| `ctx.cache.get(key)` | 命中返回值，否则 `null` |
| `ctx.cache.set(key, value, ttlSeconds?)` | 默认 TTL 300 秒，范围 1–86400 |
| `ctx.cache.delete(key)` | 删除并返回 `true` |

缓存 key 会加上 `plugin:<id>:` 前缀，插件之间互不可见；日志与调试不会暴露其他插件的数据。

### `ctx.content`（需 `content.read` 权限）

只读的已发布内容查询，不返回草稿与回收站文章。

| 方法 | 返回 |
|---|---|
| `ctx.content.getPost(slug)` | 文章详情：`id`、`title`、`slug`、`excerpt`、`cover_image`、`reading_time`、`published_at`、`updated_at`、`views`、`category_name`、`category_slug`、`tags`、`content_md`；不存在返回 `null` |
| `ctx.content.listPosts({ limit?, page?, category?, tag? })` | `{ items, total, page, totalPages }`，`limit` ≤ 20（默认 10），`page` ≤ 100 |
| `ctx.content.listCategories()` | `{ id, name, slug, post_count }[]` |
| `ctx.content.listTags()` | `{ id, name, slug, post_count }[]` |

### `ctx.settings.get(key?)`

只读站点设置，无需权限。不带参数返回白名单对象，带 key 返回单个值（不可见字段返回 `null`）。

可见字段：`site_initialized`、`site_title`、`site_description`、`site_url`、`site_footer_text`、`timezone`、`language`、`posts_per_page`、`active_theme`、`comments_enabled`、`comments_require_approval`、`seo_title_suffix`、`seo_default_description`、`seo_keywords`、`og_image`、`cache_enabled`、`permalink_pattern`。

> 以上 API 与 `ctx.fetch` 一样是**同步调用**（内部由 asyncify 挂起宿主），不要写 `await`。
> 声明 `store` / `cache` / `content.read` 任一权限的插件同样会使用 asyncify 引擎。

### `payload`

第二个参数是只读的最小事件数据：

| Hook | payload |
|---|---|
| `post.beforeCreate` | `{ post: { type, title, slug, excerpt, content_md, content_truncated, status, category_id, tags }, user: { id, role } }` |
| `post.beforeUpdate` | 同上，另加 `post.id` |
| `post.published` / `post.afterUpdate` / `post.afterDelete` | `{ post: { id, title, slug }, user?: { id, role } }` |
| `comment.beforeCreate` | `{ comment: { post_id, parent_id, author_name, content, has_email }, post: { id, slug } }` |
| `comment.created` / `comment.approved` / `comment.deleted` | `{ comment: { id, post_id, author_name }, user? }` |
| `system.initialized` | `{ user: { id, role } }` |
| `system.pluginEnabled` | `{ plugin: { id } }` |
| `system.cacheCleared` | `{}` |

Filter 的 payload 目前是 `{ path }`。

---

## `before*` 钩子与 `ctx.reject`

`post.beforeCreate` / `post.beforeUpdate` / `comment.beforeCreate` 会在**写库之前**执行，可以：

1. **返回字段补丁**：只接受白名单字段，其他字段与越界值会被忽略。
   - 文章：`title`、`slug`、`excerpt`、`content_md`、`seo_title`、`seo_description`、`seo_keywords`、`canonical_url`、`og_image`、`cover_image`、`tags`（≤20 个、每个 ≤40 字符）。
   - 评论：`status`（`approved`/`pending`/`spam`）、`content`（≤5000）、`author_name`（≤80）。
   - 插件**不能**修改 `status`（文章）、`author_id`、`type` 或权限相关字段。
2. **拒绝保存**：调用 `ctx.reject("原因")`，路由会返回 422（评论则回到页面并显示拒绝状态），数据库不会写入。

```js
plugin({
  id: "content-guard",
  name: "Content Guard",
  version: "1.0.0",
  hooks: {
    "post.beforeCreate": (ctx, payload) => {
      if (/[<script]/i.test(payload.post.content_md)) {
        ctx.reject("正文包含不允许的标签");
        return;
      }
      return { title: payload.post.title.trim(), excerpt: payload.post.excerpt || "自动摘要" };
    }
  }
});
```

- 多个插件按安装顺序执行，后一个插件看到前一个插件的修改。
- payload 中的 `content_md` 会截断到 60KB（`content_truncated: true` 表示被截断），不要依赖它做全文校验。
- 插件执行出错或超时只会记日志，**不会**阻止保存；只有 `ctx.reject` 会中断。

## 支持的 Hook

| Hook | 触发时机 | 可修改 |
|---|---|---|---|
| `post.beforeCreate` | 文章/页面写入前 | 返回字段补丁，可 `ctx.reject()` |
| `post.beforeUpdate` | 文章/页面更新前 | 返回字段补丁，可 `ctx.reject()` |
| `post.published` | 新建即发布、草稿发布、定时发布 | 只读 |
| `post.afterUpdate` | 已发布文章更新 | 只读 |
| `post.afterDelete` | 文章删除 | 只读 |
| `comment.beforeCreate` | 评论写入前 | 返回 `{ status, content, author_name }`，可 `ctx.reject()` |
| `comment.created` | 前台评论直接通过（无需审核） | 只读 |
| `comment.approved` | 后台审核通过 | 只读 |
| `comment.deleted` | 后台删除评论 | 只读 |
| `comment.replied` | 预留的后台回复事件 | 只读 |
| `system.initialized` | 初始化完成 | 只读 |
| `system.cacheCleared` | 后台清理缓存 | 只读 |
| `system.pluginEnabled` | 插件启用 | 只读 |

## 支持的 Filter

| Filter | 签名 | 返回值 |
|---|---|---|
| `head.afterRender` | `(ctx, html, payload)` | 修改后的 `</head>` 前 HTML |
| `footer.afterRender` | `(ctx, html, payload)` | 修改后的 `</body>` 前 HTML |
| `post.content` | `(ctx, html, payload)` | 修改后的文章正文 HTML（已清洗，可直接注入标记） |

Filter 必须返回字符串。返回值会被截断到 200,000 字符以内。`post.content` 的结果会随页面一起缓存，插件应在同输入下返回稳定结果。

---

## 资源与安全限制

| 项目 | 限制 |
|---|---|
| 单次指令预算 | `2000` 次 QuickJS interrupt 回调 |
| QuickJS 内存 | 8MB |
| QuickJS 栈 | 512KB |
| 源码 | 80,000 字符 |
| 日志 | 单次最多 20 条 |
| Filter 输出 | 200,000 字符 |
| 执行墙钟上限 | 30 秒（含网络等待） |
| 网络 | 任意 http/https：20 次/执行、30 秒超时、响应 5MB、重定向 5 跳 |
| `ctx.store` | 200 键/插件、key ≤ 120 字符、值 ≤ 64KB |
| `ctx.cache` | TTL 1–86400 秒、值 ≤ 64KB |
| `ctx.content` | 只读且仅 `published`；列表 ≤ 20 条/页 |
| D1 / KV / R2 / Secrets | **不可用** |
| 异步 | `async/await` 与返回 Promise 会被拒绝；`ctx.fetch` 是同步调用 |

> Workers 的 `Date.now()` 在纯 CPU 执行期间不会推进，因此 EdgePress 使用 QuickJS interrupt 次数预算，而不是墙钟时间。超出预算会中断执行并返回“插件执行超出指令预算”。
> 网络等待不计 CPU 时间，但会占用请求时长与 Workers 子请求配额（免费版 50 次/请求），请谨慎在 Filter 中联网。

### 安全边界

QuickJS 是解释器沙箱，不是绝对安全的多租户隔离边界。EdgePress 只暴露 `ctx.log/warn/error/config/fetch`，不传递宿主绑定或 Secrets；`ctx.fetch` 可以访问任意地址（包括内网与站点自身域名），因此插件应视为管理员信任的代码。运行完全不可信的第三方代码前，请同时评估 QuickJS/Wasm 解释器漏洞、CPU/内存消耗以及出站数据的外泄风险，必要时在部署平台侧限制 Worker 出站流量。

---

## 后台操作

### 安装

1. 进入 **插件 → 新建插件**。
2. 粘贴完整源码。
3. 保存。服务端会先在 QuickJS 中执行源码、读取 `plugin({...})` 元数据并校验 Hook/Filter 名称。
4. 安装后默认停用，需要手动启用。
5. 插件要用 `ctx.fetch` 必须声明 `net:` 权限；保存后会自动使用 asyncify 引擎，插件页会显示当前联网限额。

### 编辑

插件卡片 → **编辑代码**，修改后保存。源码、名称、版本、Hook/Filter 清单会即时更新，不需要重启或重新部署。

编辑时 `id` 不能改变；需要换 id 请新建插件。

### 配置

在插件源码中用 `settings` 声明配置项，后台会把它们渲染成与主题设置相同的表单（布尔开关、颜色、下拉、数字、文本），不需要手写 JSON：

```js
plugin({
  id: "my-plugin",
  // ...
  settings: {
    enabled: { type: "boolean", label: "启用", default: true },
    token: { type: "text", label: "Token", default: "" },   // 名称含 token/secret 时输入框会被遮蔽
    cacheTtl: { type: "number", label: "缓存秒数", default: 1800 },
  },
  defaults: { enabled: true, token: "", cacheTtl: 1800 }
});
```

插件通过 `ctx.config` 读取保存后的值。未声明 `settings` 的旧插件仍可配置：后台会按现有配置值的类型生成字段，编辑后以扁平字符串/数字/布尔保存。

### 日志

插件卡片 → **日志**，查看 QuickJS `ctx.log/warn/error` 输出、执行错误和超时。

### 卸载

先停用，再卸载。源码、配置与日志会一起删除。

---

## 示例

仓库中的 [`plugins/example-plugin/plugin.js`](../plugins/example-plugin/plugin.js) 可直接粘贴到后台。它会：

- 在文章发布时写日志；
- 在评论创建时写日志；
- 在初始化完成时写日志；
- 向 `</head>` 前注入一条 `<meta>`。

示例默认安装但停用。

---

## 性能建议

- 每次 Hook/Filter 都会启动一次 QuickJS runtime，插件代码应保持短小。
- 只有声明 `net:` / `store` / `cache` / `content.read` 的插件才加载 asyncify 引擎；普通插件仍走同步快路径，没有体积/速度回退。
- `ctx.store` 每次读写都是一次 D1 查询，不要在每个页面渲染的 Filter 里循环调用；`ctx.cache` 优先 KV，适合跨请求复用。
- 联网插件的执行会占用 isolate 级互斥锁，同一时刻只运行一个；不要在 Filter 中做联网，否则会拖慢整站渲染。
- 同一次执行内，方法/URL/请求体完全相同的调用会复用同一个响应，但不要把独立请求硬塞进循环。
- 大量日志会增加 D1 写入；生产环境只记录必要信息。日志按执行批量写入，单次最多 40 条。
- 生产建议使用 Workers Paid；免费计划 CPU 限制可能不足以承载复杂插件与 SSR，且子请求配额更紧。
- 插件源码/配置更新后立即生效，不需要重新部署。
