# 部署指南（Cloudflare Dashboard / Git 集成）

EdgePress 的目标是：**普通用户只需要 GitHub 与 Cloudflare 账号，在浏览器里完成全部部署与初始化。** 不需要安装 Node.js、pnpm、Wrangler、Docker，也不需要在本地执行数据库迁移。

## 1. 前置条件

| 项目 | 要求 |
|---|---|
| GitHub | Fork 仓库与触发 Cloudflare 构建 |
| Cloudflare | 已登录账号（免费计划可开始；生产建议 Paid） |
| 浏览器 | 最新版 Chrome / Edge / Safari / Firefox |
| 本地环境 | **不需要** |

## 2. Fork 仓库

1. 打开 EdgePress 仓库，点击 **Fork**，选择自己的账号。
2. 保留默认分支（通常是 `main`）。
3. 后续向该分支推送代码即可触发自动构建。

## 3. 创建 Worker 并连接 Git

1. 登录 <https://dash.cloudflare.com/> → **Workers & Pages**。
2. **Create** → **Workers** → **Connect to Git**（或 *Import a repository*）。
3. 授权 Cloudflare GitHub App，选择 Fork 的 `EdgePress` 仓库与部署分支。
4. 构建设置：

   | 字段 | 值 |
   |---|---|
   | Root directory | `/` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |

5. 点击 **Deploy**。Cloudflare 远程构建环境会执行 `npm install` → `npm run build` → `npx wrangler deploy`。Wrangler 读取根目录 `wrangler.jsonc`，上传 Worker 与 `dist/` 静态资源。

> 首次部署不需要 D1/KV/R2 绑定也能成功；绑定完成后重新部署即可。

## 4. 创建并绑定 Cloudflare 资源

在 Worker → **Settings → Bindings** 添加，变量名必须严格一致：

| 资源 | 是否必需 | 绑定变量名 | 创建位置 |
|---|---|---|---|
| D1 | **必需** | `DB` | Workers & Pages → D1 SQL Database → Create |
| KV | 推荐 | `CACHE` | Workers & Pages → KV → Create namespace |
| R2 | 可选 | `STORAGE` | R2 Object Storage → Create bucket |

保存绑定后点击 **Deployments → Deploy latest** 或重新触发构建，确保新版本持有绑定。打开 Worker 域名，应自动跳转到 `/admin/setup`。

详见 [CLOUDFLARE-BINDINGS.md](CLOUDFLARE-BINDINGS.md)。

## 5. 环境变量与 Secrets

EdgePress 不要求任何 Secret 才能启动。

| 名称 | 类型 | 必需 | 说明 |
|---|---|---|---|
| `ENVIRONMENT` | 普通变量 | 否 | 已在 `wrangler.jsonc` 中设为 `production` |
| `SITE_URL` | 普通变量 | 否 | 也可在初始化向导 / 后台设置中填写 |

不要在 Dashboard 中添加与 `wrangler.jsonc` 冲突的 `main` 或静态资源绑定。

## 6. 浏览器初始化

1. 访问 `https://<your-worker>.workers.dev/` 或自定义域名。
2. 未初始化时前台 302 到 `/admin/setup`。
3. 向导依次执行：D1 与迁移检查、KV/R2/插件绑定检查、创建管理员、写入站点信息与默认主题、可选载入示例内容。
4. 完成后入口锁定（`site_initialized = true`），无法重复安装。
5. 使用刚创建的管理员登录后台。

环境检查失败时先修复绑定，再点击“重新检查”；迁移是幂等的，不会损坏结构。

## 7. 自动更新与回滚

- 推送部署分支 → Cloudflare 自动构建并部署。
- 构建失败不会覆盖当前正常运行版本。
- 回滚：Worker → **Deployments** → 历史版本 → **Rollback**。
- 重新部署：**Deployments → Deploy latest**。
- 构建日志在 Deployments 详情中查看。
- 不需要 GitHub Actions；使用 Cloudflare 原生构建。

## 8. 自定义域名

Worker → **Settings → Domains & Routes → Add custom domain**，完成 DNS 配置。之后在后台 **设置 → 基础 → 站点 URL** 更新为自定义域名，保证 Canonical、RSS、Sitemap 正确。

## 9. 数据库结构维护

- 迁移文件位于 `migrations/`，由 Worker 首次请求自动执行。
- 已应用版本记录在 `_edgepress_migrations`，后台 **系统状态 → 数据库迁移** 可查看。
- 新增迁移：添加 `migrations/000X_xxx.sql`，并在 `src/worker/services/migrations.ts` 的 `MIGRATIONS` 数组登记。
- 用户不需要运行任何本地迁移命令。详见 [DATABASE.md](DATABASE.md)。

## 10. 验收清单

- [ ] GitHub 已连接 Cloudflare，构建成功
- [ ] Worker 可访问，`/admin/setup` 打开
- [ ] D1 绑定 `DB`，结构自动创建
- [ ] KV 绑定 `CACHE`（或明确接受降级）
- [ ] 可选：R2 绑定 `STORAGE`
- [ ] 初始化向导完成，管理员可登录
- [ ] 创建并发布文章，前台可访问
- [ ] 主题切换正常
- [ ] 评论提交与审核正常
- [ ] 备份导出、SHA-256 校验与恢复演练正常
- [ ] `/rss.xml`、`/sitemap.xml`、`/robots.txt` 可访问
- [ ] 移动端布局正常
- [ ] 回滚 / 重新部署流程已知晓

## 11. 常见部署失败

见 [TROUBLESHOOTING.md](TROUBLESHOOTING.md)。常见原因：

- 构建命令误写为 `npm run dev`（应为 `npm run build`）
- 忘记绑定 `DB`，初始化页面报数据库错误
- 在 Dashboard 与 `wrangler.jsonc` 同时声明不同的 D1 绑定
- 修改 `wrangler.jsonc` 的 assets 目录导致静态资源 404
- 初始化后忘记管理员密码，且没有配置邮件找回
