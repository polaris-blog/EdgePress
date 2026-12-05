# EdgePress

**Cloudflare Native 动态博客 CMS。** 运行在 Cloudflare Workers 上，使用 D1、KV、R2 与 Workers Static Assets，不需要独立服务器、不需要本地部署脚本。

- 前台：服务端渲染（SSR）的主题博客，参考 Cloudflare 官网设计语言
- 后台：React + [Cloudflare Kumo](https://github.com/cloudflare/kumo) 构建的 Dashboard，参考 Cloudflare Dashboard
- 部署：GitHub Fork → Cloudflare 连接仓库 → Dashboard 绑定资源 → 浏览器初始化
- 数据：D1 关系型数据库、KV 缓存（可选）、R2 媒体存储（可选）

> 当前版本的验证范围：本地 `wrangler dev`（真实 workerd 运行时）完成初始化、登录、文章发布、评论审核、主题切换、QuickJS 插件安装/编辑/Hook/Filter、媒体上传、备份校验恢复与前台 SSR 全链路验证，94 项单元测试全部通过（含 asyncify 插件联网与 ZIP 主题包）。尚未在真实 Cloudflare 账户上执行 GitHub Builds 生产部署，部署文档按 Cloudflare 官方流程编写。

---

## 快速部署（无需本地环境）

只需要 **GitHub 账号** 和 **Cloudflare 账号**。

1. **Fork** 本仓库到你自己的 GitHub。
2. 登录 Cloudflare Dashboard → **Workers & Pages** → **Create** → **Connect to Git**，选择你 Fork 的仓库与分支。
3. 构建配置：
   - Root directory：`/`
   - Build command：`npm run build`
   - Deploy command：`npm run deploy`
4. 点击部署。**首次部署会自动在你的账号里创建 D1、KV、R2**（名称见 `wrangler.jsonc`，未开通 R2 时自动跳过该绑定），
   之后的每次部署自动复用，不需要去控制台建资源，也不会被覆盖。
5. 打开你的 Worker 域名，自动跳转到 `/admin/setup`，在浏览器中完成环境检查、管理员创建与站点初始化。

详细步骤、截图对应的 Dashboard 路径与常见问题见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 与 [docs/CLOUDFLARE-BINDINGS.md](docs/CLOUDFLARE-BINDINGS.md)。

**不需要：** 安装 Node.js、pnpm、Wrangler、Docker，或本地执行迁移脚本。数据库结构由 Worker 在首次请求中幂等创建。

---

## 功能

### 前台

- 服务端渲染：首页、文章、独立页面、归档、分类、标签、搜索、404
- Markdown → 安全 HTML（sanitize-html + highlight.js），代码复制、目录、阅读时间
- 分类 / 标签 / 上一篇 / 下一篇 / 相关文章 / 评论
- SEO：自定义标题、Description、Canonical、Open Graph、Twitter Card、JSON-LD
- `/rss.xml`、`/sitemap.xml`、`/robots.txt`
- 搜索：D1 FTS5 + 中文 LIKE 回退，关键词高亮
- 两套内置主题：**EdgePress Default**（Cloudflare 官网风格）与 **Paper Journal**（编辑排版）
- 主题热切换、主题 JSON 安装、颜色等配置，无需重新部署 Worker

### 后台（Kumo）

- 控制台：真实文章/页面/评论/访问统计，系统绑定与迁移状态
- 文章：Markdown 编辑、草稿、发布、定时发布、自动保存、版本记录、预览、精选、批量操作
- 页面：独立 URL、SEO、发布状态
- 分类 / 标签 / 评论审核与回复 / 媒体库
- 主题：启用、配置、JSON 安装、删除
- 插件：QuickJS 沙箱、源码编辑、安装/启用/停用、配置、日志、卸载；`ctx.fetch`（联网）、`ctx.store`/`ctx.cache`（状态与缓存）、`ctx.content`（只读内容）、`ctx.settings`、`post.beforeCreate`/`post.beforeUpdate`/`comment.beforeCreate`（可改写或拒绝）、`post.content` 过滤器；修改即时生效
- 用户与 RBAC（Super Admin / Administrator / Editor / Author / Contributor）
- 设置：站点、阅读、评论、SEO、缓存、备份导出与校验恢复
- 系统状态：D1/KV/R2/QuickJS 运行时、迁移记录、审计日志、重建 HTML
- Light / Dark / System 三种外观，Kumo 语义化 Token

### 工程能力

- 浏览器初始化向导，初始化后锁定入口
- 版本化、幂等的 D1 迁移（`_edgepress_migrations`）
- PBKDF2-SHA256 密码哈希、HttpOnly Session、CSRF 双提交 + Origin 校验、登录/评论限流
- 主题模板引擎（继承、块、include、条件、循环、过滤器、自动转义），不使用 `eval`
- QuickJS Hook / Filter 沙箱、指令预算/内存限制、错误隔离、插件日志
- Cache API 页面缓存 + KV 配置缓存，内容版本号自动失效
- JSON / SQL 备份导出、SHA-256 完整性校验与浏览器内 JSON 恢复

---

## 技术栈

| 层 | 技术 |
|---|---|
| 运行时 | Cloudflare Workers |
| Web 框架 | Hono 4 |
| 后台 | React 19 + Cloudflare Kumo 2.19 + Tailwind CSS v4 + Phosphor Icons |
| 数据库 | Cloudflare D1（SQLite，FTS5） |
| 缓存 | Cloudflare KV + Cache API（可选 KV） |
| 存储 | Cloudflare R2（可选） |
| 插件运行时 | QuickJS WebAssembly（`@cf-wasm/quickjs` 同步引擎 + `quickjs-emscripten` asyncify 联网引擎） |
| 构建 | Vite 7 + Wrangler 4 |
| 测试 | Vitest（模板引擎、Markdown 安全、文本工具） |

---

## 本地开发（仅开发者）

最终用户不需要执行以下命令。

```bash
npm install
npm run build                 # 构建后台 SPA 到 dist/admin，并复制 public/ 到 dist/
npx wrangler dev --config wrangler.dev.jsonc
# http://127.0.0.1:8787/admin/setup
```

- `wrangler.dev.jsonc` 仅用于本地，声明本地 D1/KV/R2 模拟绑定。
- 生产 `wrangler.jsonc` 只写绑定名，`npm run deploy` 会自动创建并复用 D1 / KV / R2；Dashboard 里改的绑定会被部署覆盖。
- 其他命令：`npm run check`（类型检查）、`npm test`（单元测试）、`npm run build`。

---

## 目录结构

```
src/worker/                 Worker 入口、Hono 路由、服务、仓储、主题引擎、插件运行时
src/admin/                  React + Kumo 后台 SPA
src/shared/                 前后台共享的类型与设置定义
themes/default|paper/       主题清单 theme.json + 模板 + CSS
plugins/example-plugin/     QuickJS 示例插件源码
plugins/github-card/        GitHub 仓库卡片插件（post.content + ctx.fetch + ctx.cache）
migrations/                 版本化 D1 SQL
public/                     前台静态资源（site.js、favicon）
docs/                       部署、绑定、数据库、主题、插件、安全与设计文档
tests/                      单元测试
wrangler.jsonc              生产与 Git 集成配置（仅 main/assets/cron）
wrangler.dev.jsonc          本地开发配置（含本地绑定）
```

---

## 已知边界（不伪装成已实现）

- **插件只使用 QuickJS**：Workers 禁止宿主 `eval` / `new Function`，也禁止运行时编译 Wasm 字节。EdgePress 在 Wasm 沙箱中解释插件源码，源码保存在 D1，后台修改即时生效，不需要重新部署 Worker。插件不开放 D1、KV、R2 或 Secrets；联网需清单声明 `net:` 权限后通过 `ctx.fetch` 开放（任意 http/https，无需域名白名单），这类插件自动切换 asyncify 引擎并同步调用。
- **无 R2 时媒体上传不可用**：后台会明确提示绑定方式，不会伪造上传成功。主题与插件元数据不受影响。
- **无 KV 时降级**：配置与页面缓存退化为内存 Cache/无缓存，功能仍可用，但跨节点命中率下降。
- **备份边界明确**：JSON 恢复会校验 SHA-256 与数据结构，按 slug 合并内容；SQL 备份供 D1 Console 导入。两者都不包含用户密码、Session、Secrets、R2 媒体与主题包本体；QuickJS 插件源码会包含在 JSON/SQL 备份中。详见 [备份与恢复](docs/BACKUP-RESTORE.md)。
- **评论通知邮件未实现**；评论审核在后台完成。
- **媒体图片宽高元数据未解析**（需要图像解码，Workers CPU 成本高），仅记录文件大小与 MIME。
- **Markdown 编辑器非所见即所得**，提供实时预览与自动保存。

---

## 文档

- [浏览器部署](docs/DEPLOYMENT.md) · [初始化](docs/INSTALL.md)
- [Cloudflare 资源绑定](docs/CLOUDFLARE-BINDINGS.md)
- [数据库与迁移](docs/DATABASE.md) · [备份与恢复](docs/BACKUP-RESTORE.md)
- [主题开发](docs/THEME-DEVELOPMENT.md)
- [插件开发](docs/PLUGIN-DEVELOPMENT.md)
- [安全说明](docs/SECURITY.md)
- [故障排查](docs/TROUBLESHOOTING.md)
- [Kumo 使用规范](docs/KUMO-USAGE.md)
- [设计规范](docs/CLOUDFLARE-DESIGN.md)
- [技术可行性验证](docs/FEASIBILITY.md)

## License

MIT
