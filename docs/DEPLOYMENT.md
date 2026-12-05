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

## 3. 不需要手动创建资源

`wrangler.jsonc` 只声明绑定名和资源名，D1 / KV / R2 在**首次部署时自动创建**：

| 资源 | 自动创建的名称 | 说明 |
|---|---|---|
| D1 | `edgepress` | 必需；首次部署后打开站点会进入初始化向导 |
| KV | `edgepress-cache` | 缓存用，缺失也能运行；想叫 `edgepress` 可设构建变量 `KV_NAME=edgepress` |
| R2 | `edgepress` | 可选；账号未开通 R2 时部署前自动跳过该绑定，媒体库不可用但站点正常 |

之后的每次部署都会继承 Worker 上已有的绑定，不会重复创建，也不会清空数据。
如果想接管已有资源，把 `database_name` / `bucket_name` 改成现有名称即可（详见
[CLOUDFLARE-BINDINGS.md](CLOUDFLARE-BINDINGS.md)）。

## 4. 连接 Git 并部署

1. **Workers & Pages** → **Create** → **Workers** → **Connect to Git**（或 *Import a repository*）。
2. 授权 Cloudflare GitHub App，选择 Fork 的 `EdgePress` 仓库与部署分支。
3. 构建设置：

   | 字段 | 值 |
   |---|---|
   | Root directory | `/` |
   | Build command | `npm run build` |
   | Deploy command | `npm run deploy` |

4. 点击 **Deploy**。远程构建会执行 `npm install` → `npm run build` → `npm run deploy`。

> **Deploy command 必须是 `npm run deploy`。** 它等价于
> `wrangler deploy --x-provision --x-auto-create`，负责创建并继承 D1 / KV / R2。
> 用 `npx wrangler deploy` 时，配置文件里没有 UUID 的绑定不会自动创建，
> 而且 Dashboard 里的绑定会被部署抹掉。

打开 Worker 域名，应自动跳转到 `/admin/setup`。

## 5. 环境变量与 Secrets（写在 wrangler.jsonc 的 vars）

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
