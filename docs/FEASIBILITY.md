# 技术可行性验证（Phase 0）

本文记录 EdgePress 在 Cloudflare 平台上的能力验证、架构选择、风险与降级方案。结论基于 2026-11 的本地 `wrangler dev`（workerd）实测、Cloudflare 官方文档与 npm 上的实际包版本。

## 1. 验证结论

| 能力 | 结论 | 证据 / 处理 |
|---|---|---|
| Workers + TypeScript | 可用 | Hono 4 在 workerd 正常路由、Cookie、流式响应 |
| Workers Static Assets | 可用 | `wrangler.jsonc` 声明 `assets.directory=./dist`，后台 SPA 与 `public/` 正常返回 |
| D1 | 可用 | 迁移、索引、外键、FTS5 均实测通过 |
| D1 多语句迁移 | 需适配 | 本地 `DB.exec()` 对多行 DDL 解析异常；改为语句切分 + `DB.batch()` |
| KV | 可用（最终一致） | 仅用于缓存；未绑定时自动降级 |
| R2 | 可用且可选 | 本地模拟上传/读取/删除；未绑定时返回明确 503 |
| Cache API | 可用 | 前台 HTML 缓存命中，键包含内容版本与主题版本 |
| GitHub → Cloudflare 构建 | 支持（文档流程） | `npm run build` + `npx wrangler deploy`；未在真实账号执行本次验收 |
| Kumo | 可用 | `@cloudflare/kumo@2.19.1` + React 19 + Tailwind v4；需要 `zod@4` peer |
| 模板引擎 | 自研解释器 | Workers 禁止 `eval` / `new Function`；解释器无动态代码执行 |
| Markdown 清洗 | 可用 | `marked` + `sanitize-html` + `highlight.js` 在 workerd 正常 |
| 中英文搜索 | 可用 | 英文 FTS5；中文 LIKE 回退 |
| 动态 JS 插件 | 可用 | QuickJS Wasm 解释器；源码存 D1，安装/编辑即时生效，不需要重新部署 Worker |
| 运行时 Wasm 动态编译 | 不支持 | Workers 禁止 `WebAssembly.compile` / `instantiate(buffer)`；QuickJS 使用构建期预编译的 Wasm 模块 |
| Dispatch Namespace | 未使用 | QuickJS 方案不依赖 Workers for Platforms |
| Cron Triggers | 支持 | `wrangler.jsonc` 配置每小时第 17 分钟；定时发布与清理 |

## 2. 架构

```
Browser
  │
  ├── 前台 SSR ───────────────┐
  │                           ▼
  ├── 后台 SPA (/admin) ──▶ Workers (Hono)
  │                           │
  │                           ├── Auth / RBAC / CSRF / Rate Limit
  │                           ├── Content / Comment / Media / Settings APIs
  │                           ├── Theme Manager ── Template Engine (AST)
  │                           ├── Plugin Runtime ── QuickJS Wasm Sandbox
  │                           │                      ├── Hook / Filter
  │                           │                      └── ctx.log / ctx.config
  │                           ├── Cache (KV + Cache API)
  │                           └── D1 Repository
  │
  └── 静态资源（Workers Static Assets: /admin/assets, /static, /theme.css 由 Worker 生成）
```

分层：

```
Route → Controller → Service → Repository/Provider → Cloudflare Infrastructure
```

- 业务代码不直接依赖具体缓存/存储实现；KV/R2 可缺省。
- 主题文件保存在 D1（文本），不依赖 R2。
- 插件事件通过统一运行时分发，错误隔离。

## 3. 关键取舍

### 3.1 为什么自己写模板引擎

Workers 不支持 `eval` / `new Function`，Node 模板引擎普遍依赖动态执行。自研 AST 解释器支持 Liquid 风格语法，体积小、可控、无动态代码执行，且能严格限制上下文。

代价：功能不如 Liquid 完整（无宏、无复杂表达式、无异步过滤器），但覆盖博客主题所需。

### 3.2 为什么主题包存 D1

- 可用纯文本存储模板与 CSS，体积小（<600KB）。
- 不需要 R2 即可实现主题上传、切换、配置。
- 主题切换只更新 D1 状态并清理缓存，不需要重新部署 Worker。
- 大文件/二进制（图片、主题 ZIP）仍建议 R2。

### 3.3 插件热加载：QuickJS

Workers 禁止宿主 `eval` / `new Function`，也禁止在运行时编译 Wasm 字节。要做“后台粘贴 JS 立即执行”，可行方案是：

- 使用**预编译好的 QuickJS Wasm 解释器**；
- 把插件源码作为数据传入 QuickJS；
- 每次执行创建独立 runtime/context，执行完释放；
- 通过宿主函数桥只暴露 `ctx.log/warn/error/config`；
- 用 QuickJS interrupt 次数预算和内存上限控制资源。

EdgePress 采用 [`@cf-wasm/quickjs`](https://www.npmjs.com/package/@cf-wasm/quickjs)。Wrangler 使用 `CompiledWasm` 规则在构建期把 Wasm 模块预编译，不触发 Workers 的运行时编译限制。插件源码保存在 D1，安装/编辑/启用/停用都能即时生效。

QuickJS 方案不依赖 Workers for Platforms / Dispatch Namespace。插件不开放 D1、KV、R2、Secrets；联网需清单声明 `net:` 权限后通过 `ctx.fetch` 开放（任意 http/https，无域名白名单），联网插件自动走 asyncify 引擎（宿主异步、QuickJS 内同步），仅保留请求数、超时与体积上限以避免拖垮 Worker。它是解释器沙箱，不是绝对的多租户安全边界。

### 3.4 零本地部署

- Cloudflare Git 构建执行 `npm install` + `npm run build` + `wrangler deploy`。
- 数据库迁移在 Worker 内部由 `ensureSchema()` 执行，版本化、幂等。
- 用户在浏览器完成初始化、管理员创建、示例内容与主题选择。
- 本地 `wrangler.dev.jsonc` 仅开发者使用，不进入用户流程。

## 4. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| Workers 免费计划 CPU 限制 | PBKDF2 登录超时（实测 150k 次约 90ms，免费上限 10ms） | 默认已改为 `PBKDF2_ITERATIONS=10000`（约 5.7ms）；Paid 部署建议提升到 150000 |
| KV 最终一致性 | 多节点短时间读到旧配置 | 仅缓存非事务数据；变更时删除键并递增版本；TTL 短 |
| Cache API 无全局按标签清除 | 旧 HTML 暂存 | 缓存键包含 content_version + theme.version，内容/主题变更自动换键 |
| D1 `exec()` 多行 DDL 兼容性 | 迁移失败 | 语句切分 + batch；幂等 DDL；迁移日志与错误提示 |
| FTS5 中文分词弱 | 中文搜索不准 | 检测 CJK 自动 LIKE 回退 |
| 动态插件能力 | 插件死循环/内存占用 | QuickJS 指令预算、8MB 内存、512KB 栈、源码 80KB、Filter 输出限制、30 秒墙钟上限、D1 状态键与 KV 缓存配额 |
| 插件联网 | 内网探测、外发访客信息 | 插件视为管理员信任代码；保留超时、请求数、体积上限与出站审计；更严格的边界由部署方网络策略负责 |
| R2 未绑定 | 媒体不可用 | 明确提示与 503；主题/内容不受影响 |
| 主题模板错误 | 页面 500 | 渲染失败友好提示；默认主题兜底；后台可重装内置主题 |
| 后台 JS 体积 | 首屏较慢 | React / Kumo / Phosphor 拆分为独立 chunk 并长缓存，应用更新不再重复下载 vendor |
| 迁移并发 | 多 isolate 同时执行 | IF NOT EXISTS + INSERT OR IGNORE + 单飞（同一 isolate 合并并发检查）+ 忽略重复列错误 |
| D1 读放大 | 免费计划行读额度 | 全站页面缓存 + 分类/标签/统计聚合结果按 isolate 缓存 30s；标签同步批量化 |
| KV 写入配额 | 免费计划 1000 写/天 | 配置 TTL 300s、主题 3600s；仅在内容真正公开变化时递增版本 |
| 统计写入 | 每次浏览 1–2 次写入 | 浏览统计合并为一次 batch；缓存命中时只记路径级计数 |
| 管理员密码丢失 | 无法登录 | 文档提供 D1 重置方式；无邮件找回 |
| 第三方主题/插件 | 安全风险 | 管理员安装、模板沙箱上下文、插件最小载荷与超时 |

## 5. 账户权限与资源

需要：

- Cloudflare 账号，Workers 权限；
- D1 创建/绑定权限；
- KV 创建/绑定权限（可选）；
- R2 权限（可选，可能需启用 R2 订阅）；
- GitHub 仓库访问授权（Cloudflare GitHub App）；
- 自定义域名与 DNS 权限（可选）。

不需要：Workers for Platforms、Dispatch Namespace、Queues、Durable Objects、外部数据库/Redis。

## 6. 费用提示

Cloudflare 的免费额度与价格会调整，请以官方定价页为准：

- Workers：免费计划有每日请求与 CPU 限制；Paid 计划按请求/CPU 计费。密码哈希与 SSR 都消耗 CPU，**生产推荐 Paid**。
- D1：有存储、读/写行数免费额度；博客规模通常足够。
- KV：有读/写/存储免费额度；仅缓存用途，消耗低。
- R2：有存储免费额度，出站流量免费；媒体多时关注存储与操作次数。
- Workers Builds：有每月构建分钟数限制。
- Cron Triggers：按触发次数计入 Workers 请求。

EdgePress 没有引入任何付费第三方依赖。

## 7. 免费计划资源策略

目标：在 Workers Free / D1 Free / KV Free 额度内运行一个中小型博客。

| 资源 | 策略 |
|---|---|
| Workers 请求 | 前台 HTML 走 Cache API（默认 600s），命中时不查询 D1；`/media/*` 与静态资源不触发 schema 检查 |
| Worker CPU | 无启用插件时 QuickJS 完全短路；Markdown 只在保存时渲染；后台写操作使用轻量元数据查询（不重复渲染正文） |
| D1 行读 | 设置、主题、分类、标签、站点统计按 isolate 记忆 30s；归档月份标签只格式化一次；后台统计合并为单条 SQL |
| D1 行写 | 标签同步、批量操作、浏览统计改为 batch；草稿自动保存不递增内容版本；自动保存不写版本快照 |
| KV 读/写 | 仅缓存设置与主题（TTL 300s / 3600s），变更时显式删除；不使用 KV 做页面缓存 |
| 边缘缓存键 | 只保留 `page` 与 `q` 参数，忽略 UTM 等查询参数，避免同一页面产生大量缓存条目 |
| 浏览器缓存 | 页面 `max-age=60` + `s-maxage=600`：发布 1 分钟内对回访者可见，边缘仍命中；`/admin/assets/*` 哈希文件 immutable 一年 |
| 爬虫流量 | 扫描器路径（`.php`/`.env`/`*.zip` 等）在路由层直接 404，不查库；404 结果缓存 3 分钟；统计写入过滤爬虫与 prefetch |
| 并发合并 | 设置读取、会话校验在 isolate 内合并同批并发请求，后台一次加载十几条接口只查 1 次 |
| 后台首屏 | 路由级懒加载，登录页不再加载编辑器等全部页面；vendor 分 chunk 长期缓存 |
| 日志存储 | Cron 每小时清理 90 天前的审计日志、30 天前的插件日志、过期会话与限流记录 |

注意：登录与初始化会执行 PBKDF2 密码哈希。实测 10,000 次约 5.7ms、150,000 次约 90ms 原生 CPU，免费计划每请求上限为 10ms，因此：

- **默认工作因子取 10,000**，免费计划开箱可用（约 5.7ms，留出余量）；
- Workers Paid 建议把 `PBKDF2_ITERATIONS` 提到 `150000`，离线爆破成本提升约 15 倍；
- 该变量只影响新设置的密码与新建账户，已有哈希按自身记录的迭代数校验，调整工作因子不会导致旧密码失效。

详见 [安全说明](SECURITY.md)。

## 7. 实测记录（本次构建）

| 项目 | 结果 |
|---|---|
| 本地初始化向导 | 通过（全新 D1 状态，4 步，含示例内容） |
| 登录 / 会话 / CSRF | 通过（含无 Token 403、未登录 401） |
| 文章创建 / 发布 / 自动保存 | 通过（API + 浏览器 UI） |
| 评论提交 / 审核 / 展示 | 通过 |
| 主题切换 default ↔ paper | 通过 |
| 主题配置保存 | 通过 |
| 插件启用 / Hook 过滤 / 日志 | 通过 |
| 媒体上传 / 读取 / 删除 | 通过（本地 R2） |
| 中文 / 英文搜索 | 通过（FTS5 多词查询 + 中文 LIKE 回退） |
| 备份导出 / 完整性校验 / 恢复 | 通过（JSON/SQL 导出、SHA-256 校验、恢复演练） |
| QuickJS 插件 | 通过（安装、源码编辑、启用、Hook、Filter、日志、超时中断、联网、数据 API、内容写入前钩子与 `post.content` 过滤） |
| 移动端前后台布局 | 通过（390px / 430px 截图验收） |
| 明暗模式 | 通过 |
| 单元测试 | 34 项通过（模板引擎、Markdown 清洗、文本工具、导航菜单净化、密码工作因子、备份完整性与 SQL 快照执行） |

**未验证**：真实 Cloudflare 账户上的 Git 构建、生产 D1 迁移、真实 R2 计费与自定义域名。文档不会把这些描述为已完成的生产测试。

## 8. 结论

核心博客、主题、评论、RBAC、媒体、SEO、备份与 QuickJS 插件在 Workers + D1 上可行，且已在真实 workerd 运行时完成端到端验证。插件系统只保留 QuickJS 运行时：源码存 D1，修改即时生效，不需要重新部署 Worker；Wasm 解释器本身在构建期预编译，不触碰 Workers 禁止的运行时 Wasm 编译。
