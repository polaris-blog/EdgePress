# 插件开发（QuickJS）

EdgePress 的插件系统只保留 **QuickJS** 一种动态运行时。

插件源码保存在 D1，在 QuickJS Wasm 沙箱中执行。后台可以安装、编辑、启用、停用插件，**不需要重新部署 Worker**，也不需要单独部署插件 Worker 或绑定 Service Binding。

---

## 运行方式

- 使用 [`@cf-wasm/quickjs`](https://www.npmjs.com/package/@cf-wasm/quickjs)（底层为 `quickjs-emscripten`）。
- QuickJS 的 Wasm 模块通过 Wrangler 的 `CompiledWasm` 规则在构建期预编译，不在 Worker 运行时编译 Wasm 字节。
- 每次 Hook/Filter 执行都会创建一个独立 QuickJS runtime/context，执行完立即释放。
- 插件之间不共享全局状态；同一插件这次执行写入的变量，不会保留到下一次。
- 插件代码只支持**同步执行**，不支持 `async/await`、`fetch`、定时器或模块导入。
- 插件不能访问 `env`、D1、KV、R2、Secrets、文件系统或宿主网络。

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
| `permissions` | 字符串数组，最多 20 项；当前仅作声明 |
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

### `payload`

第二个参数是只读的最小事件数据：

| Hook | payload |
|---|---|
| `post.published` / `post.afterUpdate` / `post.afterDelete` | `{ post: { id, title, slug }, user?: { id, role } }` |
| `comment.created` / `comment.approved` / `comment.deleted` | `{ comment: { id, post_id, author_name }, user? }` |
| `system.initialized` | `{ user: { id, role } }` |
| `system.pluginEnabled` | `{ plugin: { id } }` |
| `system.cacheCleared` | `{}` |

Filter 的 payload 目前是 `{ path }`。

---

## 支持的 Hook

| Hook | 触发时机 |
|---|---|
| `post.published` | 新建即发布、草稿发布、定时发布 |
| `post.afterUpdate` | 已发布文章更新 |
| `post.afterDelete` | 文章删除 |
| `comment.created` | 前台评论直接通过（无需审核） |
| `comment.approved` | 后台审核通过 |
| `comment.deleted` | 后台删除评论 |
| `comment.replied` | 预留的后台回复事件 |
| `system.initialized` | 初始化完成 |
| `system.cacheCleared` | 后台清理缓存 |
| `system.pluginEnabled` | 插件启用 |

## 支持的 Filter

| Filter | 签名 | 返回值 |
|---|---|---|
| `head.afterRender` | `(ctx, html, payload)` | 修改后的 `</head>` 前 HTML |
| `footer.afterRender` | `(ctx, html, payload)` | 修改后的 `</body>` 前 HTML |

Filter 必须返回字符串。返回值会被截断到 200,000 字符以内。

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
| 网络 / D1 / KV / R2 / Secrets | **不可用** |
| 异步 | **不支持** |

> Workers 的 `Date.now()` 在纯 CPU 执行期间不会推进，因此 EdgePress 使用 QuickJS interrupt 次数预算，而不是墙钟时间。超出预算会中断执行并返回“插件执行超出指令预算”。

### 安全边界

QuickJS 是解释器沙箱，不是绝对安全的多租户隔离边界。EdgePress 只暴露 `ctx.log/warn/error/config`，不传递宿主绑定或 Secrets；但如果你要运行完全不可信的第三方代码，仍然应该评估 QuickJS/Wasm 解释器漏洞、CPU 与内存消耗风险。

---

## 后台操作

### 安装

1. 进入 **插件 → 新建插件**。
2. 粘贴完整源码。
3. 保存。服务端会先在 QuickJS 中执行源码、读取 `plugin({...})` 元数据并校验 Hook/Filter 名称。
4. 安装后默认停用，需要手动启用。

### 编辑

插件卡片 → **编辑代码**，修改后保存。源码、名称、版本、Hook/Filter 清单会即时更新，不需要重启或重新部署。

编辑时 `id` 不能改变；需要换 id 请新建插件。

### 配置

插件卡片 → **配置**，保存 JSON 对象，插件通过 `ctx.config` 读取。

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
- 不要在 Filter 中做重循环；Filter 会在页面渲染时执行。
- 大量日志会增加 D1 写入；生产环境只记录必要信息。
- 生产建议使用 Workers Paid；免费计划 CPU 限制可能不足以承载复杂插件与 SSR。
- 插件源码/配置更新后立即生效，不需要重新部署。
