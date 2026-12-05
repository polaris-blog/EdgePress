# Cloudflare 资源绑定

## 绑定速查

| 绑定变量 | 类型 | 必需 | 缺失时的行为 |
|---|---|---|---|
| `DB` | D1 Database | **是** | 无法初始化、无法读写内容；初始化向导显示错误 |
| `CACHE` | KV Namespace | 否（推荐） | 配置/主题缓存退化为每 isolate 内存缓存；页面 Cache API 仍可用 |
| `STORAGE` | R2 Bucket | 否 | 媒体库明确提示未绑定，上传接口返回 503；主题/插件/文章不受影响 |
| `ASSETS` | Workers Static Assets | 由配置声明 | 由 `wrangler.jsonc` 管理，**不要**在 Dashboard 重复添加 |

> 插件运行时是内置 QuickJS Wasm，不需要 `PLUGIN_SERVICE` 或任何 Service Binding。

## 零配置部署（默认行为）

`wrangler.jsonc` 里**只写绑定名和资源名，不写 UUID**：

```jsonc
"d1_databases":  [{ "binding": "DB",      "database_name": "edgepress" }],
"kv_namespaces": [{ "binding": "CACHE" }],
"r2_buckets":    [{ "binding": "STORAGE", "bucket_name": "edgepress" }]
```

配合部署命令 `npm run deploy`（内部执行 `wrangler deploy --x-provision --x-auto-create`）：

| 场景 | 行为 |
|---|---|
| 第一次部署（账号里没有这些资源） | 自动创建 D1 `edgepress`、KV `edgepress-cache`、R2 `edgepress` |
| KV 名称想改成 `edgepress` | 设构建环境变量 `KV_NAME=edgepress`（脚本会创建或复用该命名空间并绑定）；也可以部署后在控制台把 `edgepress-cache` 改名，改名不影响绑定 |
| 第二次及以后部署 | 继承 Worker 上已有的绑定；如果 Worker 上没有，就按名字复用同名资源，**不会重复创建、不会清空数据** |
| 账号里已有同名 D1 / 桶 | 直接复用（按 `database_name` / `bucket_name` 匹配） |
| KV 名称规则 | KV 绑定没有名称字段；wrangler 自动创建时固定叫 `<Worker 名>-cache`（`edgepress-cache`），且**不会按名字认领已有命名空间**，重名会报 `10014`。`npm run deploy` 会先按标题查一遍，查到就注入 id 复用，不会重复创建 |
| 账号未开通 R2 | 部署前自动检测并跳过 `STORAGE`（仍然一次部署成功）；媒体库不可用，其他功能正常；开通 R2 后重新部署即可 |
| 已经手动填了 `database_id` / `id` | 完全跳过自动创建，行为与以前一致 |

因此普通用户只需要：**Fork → 连接 Git → Build command `npm run build` → Deploy command `npm run deploy`**，不需要先去控制台建资源。

部署命令只有一条，R2 由脚本自动判断，不需要为“有没有 R2”准备两套命令。
需要强制控制时加环境变量（在构建环境里配置即可）：

| 环境变量 | 行为 |
|---|---|
| `R2_MODE=auto`（默认） | 探测账号能力：不可用则跳过 `STORAGE`，可用则正常绑定 |
| `R2_MODE=keep` | 始终保留 `STORAGE`（账号确实有 R2，只是构建 token 列表权限不足时用） |
| `R2_MODE=skip` | 始终不绑定 `STORAGE`（确定不用媒体库，省一次探测） |
| `KV_NAME=edgepress` | KV 命名空间使用该标题：存在则复用，不存在则创建后绑定 |

> 部署命令必须是 `npm run deploy`。`npx wrangler deploy` 不会自动创建资源，
> 在配置没有 ID 时会失败或在没有绑定的情况下部署——这正是“每次重新部署绑定就没了”的原因。

## 接管已有资源（进阶）

已经手动建过资源、或从旧版本升级上来的站点，二选一：

1. **按名称复用（推荐）**：把 `wrangler.jsonc` 里的 `database_name` 改成你现有 D1 的名称，
   `bucket_name` 改成现有桶名。部署时按名称匹配并复用，数据保持不变。
2. **固定 ID**：直接填 `database_id` / `id`，完全跳过自动创建。

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "my-blog",
                   "database_id": "从控制台复制的 Database ID" }],
"kv_namespaces": [{ "binding": "CACHE", "id": "从控制台复制的 KV ID" }]
```

取值位置：

- D1：控制台 → Workers & Pages → **D1** → 数据库 → **Database ID**
- KV：控制台 → Workers & Pages → **KV** → 命名空间 → **ID**
- R2：控制台 → **R2** → 存储桶名称

## 为什么不能只配 Dashboard

`wrangler deploy` 把 `wrangler.jsonc` 当作唯一事实来源。Git 集成的每次构建都会执行部署，
结果是：

| 你在 Dashboard 做的事 | 下一次自动部署后 |
|---|---|
| 添加或修改 D1 / KV / R2 绑定 | **被删除**（配置文件里没有对应条目） |
| 添加或修改普通变量（Variables） | **被覆盖**，以 `vars` 为准 |
| 添加 Secret（Dashboard Secret / `wrangler secret put`） | 保留，不受影响 |

所以绑定要么写在配置文件里（本文档的做法，写了就被保留），要么由 `npm run deploy` 自动创建并继承。
Dashboard 只适合临时排查，不适合作为长期配置来源。

## 环境变量

普通变量写在 `wrangler.jsonc` 的 `vars` 里（Dashboard 中的同名变量会被覆盖）：

- `ENVIRONMENT`：`production`
- `SITE_URL`：可选，也可留空后在后台设置页填写
- `PBKDF2_ITERATIONS`：密码哈希工作因子。默认 `150000`；免费计划（10ms CPU/请求）必须设为 `10000`，否则登录超时

真正的密钥才用 Secret（`wrangler secret put NAME`），Secret 不会随部署清除。
EdgePress 自身不需要任何 Secret。

## QuickJS 插件（无需绑定）

插件运行时随 Worker 一起构建，使用预编译的 QuickJS Wasm 模块。插件源码、配置和日志都保存在 D1，**不需要**添加 Service Binding、Worker 或额外资源。

## 常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 自动部署后 `DB` / `CACHE` 消失 | Deploy command 仍是 `npx wrangler deploy`，且配置里没有绑定条目 | 把 Deploy command 改成 `npm run deploy`，保留配置文件里的绑定段 |
| 部署后站点变成初始化向导 | 自动创建了一个新的空 D1（旧库名与 `database_name` 不一致） | 把 `database_name` 改成旧库名或填 `database_id` 后重新部署，旧数据仍在 |
| 部署成功但域名/数据都不对 | `wrangler.jsonc` 的 `name` 与 Cloudflare 上的 Worker 名称不一致，部署到了另一个 Worker | 把 `name` 改成现有 Worker 名称 |
| 构建提示绑定配置有问题 | `binding` 名字写错（应用只认 `DB` / `CACHE` / `STORAGE`） | 按提示修正，构建期会拦住 |
| 初始化页面提示 `DB` 未绑定 | 绑定名不是 `DB`，或部署时 R2/D1 创建失败 | 查看构建日志中的 provisioning 错误 |
| `D1_ERROR: no such table` | 迁移未执行 | 刷新初始化页面，或查看系统状态中的迁移错误 |
| 媒体上传 503 | 没有 `STORAGE`（账号未开通 R2 时会被自动跳过） | 开通 R2 后重新部署 |
| 缓存状态显示未绑定 | 没有 `CACHE` | 可选；在配置里加回 `kv_namespaces` 后重新部署 |
| 静态资源 404 | 构建产物未生成 | 确认 `npm run build` 成功，`dist/admin/index.html` 存在 |
