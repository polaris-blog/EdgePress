# 安全说明

本文说明 EdgePress 已实现的安全措施、威胁模型与已知边界。不要把它当作安全认证；上线前请结合自己的风险要求做审计。

## 认证

- 密码使用 **PBKDF2-HMAC-SHA256**，16 字节随机盐，**默认 10,000 次迭代**（适配 Workers 免费计划 10ms CPU 配额），格式 `pbkdf2$iterations$salt$hash`（迭代数随哈希保存，升级工作因子不会让旧密码失效）。
- 登录名不存在时同样执行一次等量哈希，避免通过响应时间枚举用户名。
- 工作因子可用环境变量 `PBKDF2_ITERATIONS` 调整（10,000–600,000）。**Paid 计划建议设为 150,000**；默认的 10,000 以离线爆破成本换取免费计划可用性，请配合强密码与登录限流。
- 校验使用恒定时间比较，避免时序侧信道。
- 密码最少 8 位（前端与服务端均校验），上限 128 位。
- 登录失败不区分“用户不存在”与“密码错误”。
- 登录限流：每个 IP 10 分钟 12 次，每个标识符 10 分钟 8 次；初始化接口每个 IP 10 分钟 10 次；评论每个 IP 5 分钟 6 次。
- 登录成功写入 `auth.login` 审计日志；失败写入 `auth.login_failed`（不记录密码）。

> **CPU 提示（实测）**：PBKDF2-SHA256 的实测开销为 10,000 次约 5.7ms、150,000 次约 90ms 原生 CPU。Workers 免费计划每请求 CPU 上限为 10ms，因此默认值取 10,000。
>
> - 免费计划：保持默认 10,000（登录约 5.7ms，留出余量）。
> - Paid 计划（默认 30s CPU）：把 `PBKDF2_ITERATIONS` 改为 150,000，离线爆破成本提升约 15 倍。
> - 已有密码按哈希中记录的迭代数校验，调整该变量不会让旧密码失效。
> - 前台匿名浏览、缓存命中的页面渲染不涉及密码哈希。

## 会话

- 随机 32 字节 Token，仅通过 `HttpOnly`、`SameSite=Lax` Cookie 传递。
- 数据库只保存 Token 的 SHA-256，泄露数据库无法直接复用会话。
- 会话 7 天过期；过期 Token 会被拒绝并清理。
- HTTPS 下设置 `Secure`；本地 HTTP 开发不设置。
- 退出登录删除服务端会话并清除 Cookie；修改密码/停用用户会清理该用户的全部会话。
- 会话不存 KV，避免最终一致性问题。

## CSRF

- 所有后台写操作（POST/PUT/PATCH/DELETE）要求：
  1. `Origin` / `Referer` 与请求 Host 同源；
  2. `Sec-Fetch-Site` 不是跨站；
  3. `X-CSRF-Token` 请求头与 `ep_csrf` Cookie 双提交匹配。
- `ep_csrf` 不是 HttpOnly，供前端读取；它本身不能用于认证。
- 登录接口只做同源检查（此时还没有会话）；初始化接口额外限流。
- 公开评论表单走同源检查、蜜罐字段与限流，不要求 CSRF Token（否则匿名访客无法提交）。

## 权限（RBAC）

| 角色 | 能力 |
|---|---|
| Super Admin | 全部；可授予/修改 Super Admin |
| Administrator | 站点设置、用户、主题、插件、全部内容 |
| Editor | 全部内容、评论审核、分类/标签 |
| Author | 自己的文章；可发布；不能管理站点 |
| Contributor | 自己的草稿；不能发布、不能建页面 |

服务端在每个写接口重新校验角色与资源归属，不依赖前端隐藏菜单。系统保证至少保留一个 Super Admin，禁止删除/停用自己。

## 输入与注入

- 请求体使用 Zod 校验，限制长度、类型、枚举。
- 所有 D1 查询使用 `.bind()` 参数化，不拼接用户输入。
- 排序、分页参数均为白名单或数值化。
- 媒体 `storage_key` 拒绝 `..` 与空值，只允许读取 `/media/` 前缀。
- 页面 slug 禁止与系统路径（admin/api/post/page/category/tag/search/archive/...）冲突。
- 主题 URL 生成使用 `encodeURIComponent`。

## XSS

- Markdown 保存时使用 **sanitize-html** 清洗：
  - 允许有限的标签与属性；
  - 禁止 `script`、事件处理属性、`javascript:` 协议；
  - iframe 仅允许 YouTube / Bilibili / Vimeo 白名单；
  - 外链自动加 `rel="noopener noreferrer nofollow"`。
- 模板输出默认 HTML 转义；只有 `{{{ }}}`、`| safe` 用于已清洗正文、JSON-LD、主题 CSS 变量。
- JSON-LD 序列化时将 `<` 转义为 `\u003c`，防止提前闭合 `script`。
- 搜索关键词高亮先转义再插入 `<mark>`。
- 响应头设置 CSP（`default-src 'self'`，限制脚本/样式/iframe 来源）、`X-Content-Type-Options: nosniff`、管理员页面 `X-Frame-Options: DENY`。
- 前台评论按纯文本渲染，不执行 HTML。

## 文件上传

- 仅允许：JPEG、PNG、WebP、GIF、AVIF、PDF。
- 大小上限 10MB。
- 服务端再次校验 MIME，不依赖扩展名。
- 随机文件名 + 日期前缀，防止路径穿越与覆盖。
- 响应带 `nosniff`、长缓存；PDF 使用浏览器内置查看器。
- 未绑定 R2 时明确返回 503，不产生假记录。
- 删除文件同时删除 R2 对象与 D1 元数据。

## 插件与主题

- 主题包（ZIP）安装仅管理员可操作；压缩包 ≤ 5MB、解压后 ≤ 4MB、条目 ≤ 400，拒绝 ZIP64/加密/分卷包与二进制文件；随后校验 id、文件路径、总大小、模板映射与配置类型。
- 主题模板无法访问 `env`、数据库、Secrets；没有服务端 JavaScript 执行。
- 插件只使用 QuickJS Wasm 沙箱：
  - 源码保存在 D1，安装/编辑仅管理员可操作；
  - 每次执行创建独立 runtime/context，执行完释放；
  - 只暴露 `ctx.log/warn/error/config` 与最小事件载荷；
  - 不传递 Secret、D1、KV、R2（事件 payload 原样可见，联网插件自行决定是否外发）；
  - 8MB 内存、512KB 栈、指令预算、80KB 源码限制、10 秒墙钟上限；
  - 异常、超时与日志写入隔离，不影响主请求。
- 插件联网需在清单声明 `net:` 权限（不要求域名白名单，插件视为管理员信任的代码）：
  - 只允许 `http/https`，`file:`/`ftp:` 等协议被拒绝；
  - 为避免拖垮 Worker，保留技术性上限：20 次/执行、30 秒超时、请求体 1MB、响应 5MB、重定向 5 跳；
  - 单次执行内相同请求复用响应，只计一次预算；
  - 出站日志只记录主机与路径，不记录查询字符串；日志按执行批量写入；
  - 安全边界由部署方负责：如需限制出站流量，请在云平台侧配置网络策略或防火墙。
- 联网插件使用 asyncify 引擎，且同一 isolate 内串行执行（单个 Wasm 挂起栈）；插件必须同步调用 `ctx.fetch`，`async/await` 会被拒绝。
- 内容钩子只能改白名单字段：`post.beforeCreate`/`post.beforeUpdate` 不能改 `status`、`author_id`、`type`；`comment.beforeCreate` 只能改 `status`、`content`、`author_name`，长度按原 schema 二次校验；`ctx.reject` 会中止写库。
- 数据能力按权限隔离：
  - `ctx.store` 读写 `plugin_state`，按 `plugin_id` 命名空间隔离，卸载插件时整表清除；
  - `ctx.cache` 使用 `plugin:<id>:` KV 前缀，插件之间互不可见；
  - `ctx.content` 只读 `published` 文章/页面，不返回草稿与回收站内容；
  - `ctx.settings.get` 只暴露白名单字段，数据库版本号等内部字段不可见；
  - 状态键 ≤ 200 个/插件、值 ≤ 64KB，缓存 TTL ≤ 24 小时。
- QuickJS 是解释器沙箱，不等同于独立进程级隔离；不应把完全不可信的第三方代码当作零风险执行。
- 宿主不使用 `eval` / `new Function`；Wasm 解释器在构建期预编译（`CompiledWasm`），不在运行时编译插件 Wasm 字节。

## Secrets 与配置

- EdgePress 不需要任何第三方密钥即可运行。
- 若添加 Secret，只能在 Cloudflare Dashboard / Wrangler Secret 中配置，禁止写入代码、D1 或前端。
- 后台 API 从不返回环境变量、Session、密码哈希。
- 备份导出不包含用户密码、Session、Secrets。
- JSON 恢复前重新计算 SHA-256 校验值并验证数据结构；校验失败不写入数据库。恢复接口要求管理员权限与 CSRF Token。

## 速率限制与审计

- 限流记录在 D1 `rate_limits`，通过 Cron 清理过期项。
- 审计日志记录登录、内容、评论、主题、插件、用户、设置、缓存、`backup.restored` 等操作，可在后台查看。
- 日志不记录密码、Cookie、Token。

## 部署安全建议

- 强制 HTTPS（Cloudflare 默认），开启 HSTS（代码在 HTTPS 响应中设置）。
- 为 `*.workers.dev` 设置自定义域名，便于 Cookie 与 CSRF 判断。
- 生产环境使用 Workers Paid，避免 CPU 限制导致登录失败。
- 在 Cloudflare WAF 中为 `/admin/*` 与 `/api/admin/*` 增加额外访问控制（可选：Cloudflare Access）。
- 定期导出 JSON / SQL 备份，验证完整性校验值，并为 R2 配置生命周期/备份策略。
- 不要把 D1 数据库直接暴露给第三方；D1 HTTP API 需要账号权限。
- 插件源码只允许管理员安装和编辑；不要给不可信用户开放插件管理权限。

## 已知边界

- 没有邮箱验证、邮件找回密码、双因素认证；管理员密码丢失需要直接操作 D1 重置。
- CSP 允许 `style-src 'unsafe-inline'`（React/Kumo 内联样式需要）与 `script-src 'unsafe-inline'`（后台入口的内联主题脚本需要）。这降低了 CSP 对注入的防护强度，但正文已服务端清洗。
- 评论没有验证码，仅有蜜罐、频率限制与审核；公开博客可能收到垃圾评论，建议开启审核。
- 主题/插件是管理员信任的代码/模板，安装第三方包前应审查。
- Workers 免费计划的 CPU 限制不属于应用层可修复的问题。
