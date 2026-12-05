# 故障排查

## 初始化与环境

### 打开站点一直跳到 `/admin/setup`，但页面报数据库错误

- 检查 Worker 是否绑定了 **D1**，变量名必须是 `DB`（大小写敏感）。
- 检查绑定后是否重新部署。
- 查看 Worker 日志中的 `D1_ERROR`。
- 访问 `/api/setup/status` 可以看到 `database`、`schema`、`pending` 的具体错误。

### 环境检查一直显示“数据库结构未创建”

- 首次访问会自动执行迁移。若失败，通常是 D1 权限/绑定问题。
- 在 D1 控制台确认存在 `_edgepress_migrations` 表。
- 自动迁移失败时，可在 Dashboard 的 D1 Console 手动执行 `migrations/0001_init.sql`，然后插入迁移记录（见 [DATABASE.md](DATABASE.md)）。
- 不要删表重试，除非确定没有数据。

### 初始化按钮报“站点已经初始化”

- 初始化完成后入口被锁定，这是安全设计。
- 需要重新安装时，必须先备份并清空 D1 中的 `users` 与 `settings.site_initialized`，或重建数据库。

---

## 登录与权限

### 登录返回 429

触发登录限流（IP 10 分钟 12 次 / 标识符 8 次）。等待 10 分钟，或清理 D1 `rate_limits` 中对应记录。`/api/setup` 也有独立限流。

### 登录提示 CSRF 校验失败

- 刷新后台页面，让 `ep_csrf` Cookie 重新下发。
- 检查是否通过不同域名（`workers.dev` 与自定义域名）混用；Cookie 不跨域。
- 检查反向代理是否剥离了 `Origin` 或 Cookie。
- 不要在浏览器隐私模式下同时打开多个不同环境。

### 后台空白 / 一直显示“正在验证会话”

- 打开浏览器控制台，检查 `/api/auth/me` 是否 500。
- 检查构建产物：`dist/admin/index.html` 是否存在；`npm run build` 是否成功。
- 检查 `/admin/assets/...` 是否 404；若使用自定义 assets 配置，恢复 `wrangler.jsonc` 中的 `assets.directory = "./dist"`。
- 检查 CSP 是否拦截了脚本（控制台会有提示）。

### 作者看不到设置/用户菜单

这是 RBAC 的正常行为。Editor/Author 只能看到内容相关页面；直接访问管理页会被服务端拒绝。

---

## 内容与渲染

### 文章页 500，显示“模板渲染失败”

- 后台 **主题** 切换到默认主题排除自定义主题问题。
- 检查主题模板语法：`{% endif %}` / `{% endfor %}` 是否闭合，过滤器名称是否存在。
- 错误信息会显示在 500 页面与 Worker 日志中。
- 使用“重装内置主题”恢复默认模板。

### 页面显示转义后的 HTML（例如 `<h2>` 变成文本）

- 正文必须使用 `{{{ post.content_html }}}`（三花括号）输出。
- 自定义主题若使用 `{{ post.content_html }}`，会被自动转义；这是安全设计，不是 bug。

### 代码块没有复制按钮

- 旧内容是在 sanitizer 升级前保存的，`content_html` 里没有按钮。
- 后台 **系统状态 → 重建内容 HTML**，会重新渲染所有文章并递增缓存版本。

### 图片/iframe 被移除

- sanitize-html 只允许特定标签和 iframe 域名（YouTube、Bilibili、Vimeo）。
- 图片协议只允许 http/https/data。
- 这是有意为之，不支持任意 `<script>` 或内联事件。

### 中文搜索没有结果

- 中文查询走 LIKE 回退，需要文章正文中包含完整关键词。
- 英文/数字走 FTS5；如果刚更新文章，FTS 已同步重建。
- 检查搜索词是否超过 80 字符。

### 定时文章没有自动发布

- Cron 在 `wrangler.jsonc` 中配置为每小时第 17 分钟。
- 也可以后台 **系统状态 → 发布到期文章** 立即执行。
- 确认文章的发布时间早于当前时间，且状态为“定时发布”。
- Cron 触发后内容版本号会递增，缓存自动失效。

### 修改永久链接后旧链接 404

EdgePress 不保存历史 URL 重定向。修改永久链接结构后，旧链接会失效。请谨慎修改，必要时在外部配置重定向。

---

## 媒体与 R2

### 上传返回 503

未绑定 `STORAGE`。在 Dashboard 添加 R2 Bucket Binding，变量名 `STORAGE`，然后重新部署。系统不会在没有 R2 时假装上传成功。

### 上传成功但图片 404

- 确认绑定的是同一个 Bucket。
- 旧版本上传的 key 带 `media/` 前缀，读取逻辑已兼容；新上传不带前缀。
- 检查 `storage_key` 是否包含 `..`（会被拒绝）。

### 支持 SVG 吗

不支持。SVG 可以携带脚本，出于安全考虑禁止上传。需要矢量图标时请使用受信任的静态资源。

---

## 主题与插件

### 主题切换后前台没变化

- 强制刷新；页面缓存键包含内容版本与主题版本，切换会递增版本。
- 检查主题是否真的处于“使用中”。
- 自定义主题 `version` 未变化时，Cache API 可能仍返回旧 HTML；在后台清理缓存，或提升主题版本后重新安装。

### 安装主题提示 ZIP 无效

- 上传的必须是 `.zip` 文件（压缩包需含中央目录，不是 `.tar.gz` 或改后缀的 JSON）。
- 不支持 ZIP64、分卷与加密压缩包；请用普通 ZIP（deflate/stored）重新打包。
- ZIP 根目录（或唯一的一层主题目录）必须包含 `theme.json`。
- `templates` 中的路径必须存在于压缩包内，且路径不能包含 `..`。
- 主题包只接受 UTF-8 文本文件；包含图片等二进制文件时会报错。
- 压缩包 ≤ 5MB、解压后 ≤ 4MB、文本总大小 ≤ 600KB。

### 插件启用了但没有日志

- 检查事件是否真的触发（发布文章、评论通过）。
- 刷新插件页，确认状态为“运行中”。
- 打开插件日志，查看是否有 QuickJS 执行错误或“超出指令预算”。
- 检查源码中的 Hook 名称是否在支持列表内。
- 在 Worker Logs 中查看 QuickJS/Wasm 相关错误。

### 插件保存时提示校验失败

- 源码必须调用 `plugin({...})`，并包含合法 `id`、`name`、`version`。
- `hooks` / `filters` 只能使用文档中的名称。
- 单次安装会执行一次源码；死循环或过重初始化会触发指令预算。
- 源码不能使用 `import`、`export`、`async/await` 或 Node API。`ctx.fetch` 是同步调用，不要写 `await ctx.fetch(...)`。

### 插件联网报错

- `未声明联网权限`：在清单 `permissions` 中加入 `net:*`（或 `net:api.example.com`），保存后再启用。
- `插件只能访问 http/https 地址`：换用公网 `http/https` URL，`file:`、`ftp:`、`data:` 都不支持。
- `网络请求超时（30000ms）`：外部服务过慢；插件应容错，不要阻塞主流程。
- `单次执行最多发起 20 个网络请求`：合并请求或减少调用次数（相同请求会自动复用）。
- `请求体超过 1MB 限制` / 响应被截断（`truncated: true`）：缩小提交或拉取的数据量。
- `插件使用了 ctx.store/ctx.cache/ctx.content 但未声明 … 权限`：在 `permissions` 里补上 `store` / `cache` / `content.read`。
- `每个插件最多保存 200 个 ctx.store 键`：先 `ctx.store.keys()` 清理旧键，或改用 `ctx.cache`。
- `ctx.store 的 key 只能包含…`：key 只允许字母、数字与 `. _ : -`。
- `插件 Hook/Filter 必须使用同步写法`：把 `async (ctx) => { await ctx.fetch() }` 改成 `(ctx) => { const res = ctx.fetch() }`。
- 联网插件执行比普通插件慢约 40%，且同一 isolate 内串行；不要在 `head.afterRender` / `footer.afterRender` 中联网。
- 域名不再需要白名单；如果请求仍失败，检查 Worker 自身出站网络策略与目标服务是否可达。

### GitHub 卡片插件没有渲染

- 确认正文里是 `[[github:owner/repo]]`（或 `[[gh:owner/repo]]`），保存后打开文章页；后台编辑器预览也会触发渲染。
- 确认插件已启用，且配置/日志里没有 `GitHub API 403/404`：未配置 token 时每小时只有 60 次请求，超限会降级为普通链接。
- 卡片 HTML 走页面缓存，改完插件后在后台清理缓存再看。
- 仓库描述、语言等来自 GitHub API，插件已做 HTML 转义；自定义样式请改插件源码里的内联 `style`。

### 保存文章/评论被插件拒绝

- 返回「插件拒绝保存：…」说明某个 `post.beforeCreate` / `post.beforeUpdate` 插件调用了 `ctx.reject()`；按提示修改内容，或先在插件页停用该插件。
- 评论提交后回到页面并显示 `rejected`：`comment.beforeCreate` 插件拒绝了这条评论。
- 插件抛错只会写插件日志，不会阻止保存；只有 `ctx.reject` 会中断，检查插件日志定位异常。
- `post.content` filter 的结果会随页面缓存，改了插件逻辑后请在后台清理缓存。

### 插件代码更新后主站没变化

- QuickJS 插件保存后会立即更新 D1 源码，不需要重新部署 Worker。
- 确认保存成功，并刷新页面 / 清理页面缓存。
- 若源码中的 `id` 被修改，更新会被拒绝；请保持 id 不变。
- 不存在宿主 `eval`，也不会在运行时编译插件 Wasm 字节。

---

## 缓存

### 修改内容后前台仍是旧页面

- 保存内容会递增 `content_version`，Cache API 键随之变化，正常应立即更新。
- 若使用自定义缓存或 CDN 规则，清空对应缓存。
- 后台 **设置 → 缓存与备份 → 清理全部缓存**。

### KV 未绑定会怎样

- 配置缓存退化为每 isolate 内存缓存（30 秒）。
- 功能不中断，但多节点之间可能短暂不一致。
- 这不是故障，是设计好的降级。

---

## 构建与部署

### Cloudflare 构建失败

- Build command 必须是 `npm run build`。
- 确认 `package.json` 的依赖可安装；不要删除 `@cloudflare/kumo`。
- 构建日志中若提示 TypeScript 错误，本地执行 `npm run check` 定位。
- 构建失败不会覆盖线上版本，可在 Deployments 中查看历史。

### 部署成功但页面 503 “后台尚未构建”

- `dist/admin/index.html` 不存在。检查构建命令是否执行了 Vite，且输出目录为 `dist/admin`。
- `assets.directory` 必须是 `./dist`。

### 绑定在部署后消失

- 不要在 `wrangler.jsonc` 中同时声明生产 D1/KV/R2；以 Dashboard 为准。
- 重新在 Dashboard 绑定并重新部署。
- 参考 [CLOUDFLARE-BINDINGS.md](CLOUDFLARE-BINDINGS.md)。

### 免费计划登录失败 / 超时（`1102` / `exceeded CPU`）

PBKDF2 密码哈希的实测开销：150,000 次迭代约 110ms 原生 CPU，而免费计划每请求只有 10ms。两种处理方式：

1. 生产环境使用 Workers Paid（默认 30s CPU），无需改配置。
2. 必须留在免费计划时，在 Worker 变量中设置 `PBKDF2_ITERATIONS=10000`（约 7ms）。这会降低离线爆破成本，请同时使用长密码并保留登录限流。

修改只影响之后设置的密码；已有账户的哈希按自身记录的迭代数校验，因此升级回 150000 也不需要重设密码。

---

## 数据恢复

- 后台 **设置 → 缓存与备份** 可导出 JSON / SQL 备份，并选择 JSON 文件做恢复前完整性校验。
- 校验失败时会显示具体错误（版本、SHA-256、数据结构、重复 slug 等），不会写入数据。
- 校验通过后点击“开始恢复”；恢复按 slug 合并内容，不会恢复用户密码、Session、Secrets 与 R2 文件。
- SQL 备份在 Cloudflare D1 Console 中导入，适合离线迁移；导入前确认目标库已完成初始化。
- 误删文章：D1 的 Time Travel 可以恢复到某个时间点（Cloudflare 功能，受保留期限制）。
- 误删主题/插件：内置的可重新扫描，第三方主题需重新安装主题包。
- 详细规则与回滚建议见 [BACKUP-RESTORE.md](BACKUP-RESTORE.md)。

---

## 仍然无法解决？

收集以下信息再排查：

1. `/api/setup/status` 返回内容（初始化阶段）
2. Worker Logs 中对应时间的错误
3. 浏览器 Console / Network 的错误
4. 后台 **系统状态** 页面截图（绑定、迁移、插件日志）
5. 最近一次部署的构建日志

不要公开粘贴包含 Session Cookie、密码或 Secret 的内容。
