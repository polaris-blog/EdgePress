# Cloudflare 资源绑定

## 绑定速查

| 绑定变量 | 类型 | 必需 | 缺失时的行为 |
|---|---|---|---|
| `DB` | D1 Database | **是** | 无法初始化、无法读写内容；初始化向导显示错误 |
| `CACHE` | KV Namespace | 否（推荐） | 配置/主题缓存退化为每 isolate 内存缓存；页面 Cache API 仍可用 |
| `STORAGE` | R2 Bucket | 否 | 媒体库明确提示未绑定，上传接口返回 503；主题/插件/文章不受影响 |
| `ASSETS` | Workers Static Assets | 由配置声明 | 由 `wrangler.jsonc` 管理，**不要**在 Dashboard 重复添加 |

> 插件运行时是内置 QuickJS Wasm，不需要 `PLUGIN_SERVICE` 或任何 Service Binding。

## 配置与 Dashboard 的优先级

EdgePress 采用明确策略：

- **`wrangler.jsonc`** 只声明：`main`、兼容日期、`assets`、`triggers`、`vars`。
- **所有生产资源绑定（D1 / KV / R2）在 Cloudflare Dashboard 中添加。**
- `wrangler.dev.jsonc` 是本地开发专用，包含本地模拟绑定。
- 不要在 `wrangler.jsonc` 中写入生产 `database_id`、KV id 或 R2 bucket：Git 集成部署时可能与 Dashboard 绑定冲突，导致部署后绑定丢失。

如果必须把绑定写进配置文件（例如多环境管理），请只保留一种来源，并在文档与团队内明确，不要同时维护两套。

> Workers Static Assets 的 `ASSETS` 绑定必须保留在 `wrangler.jsonc` 中，Dashboard 不需要也不应该重复配置。

## 在 Dashboard 添加绑定

1. 打开 Cloudflare Dashboard → **Workers & Pages** → 选择 EdgePress Worker。
2. 进入 **Settings** → **Bindings**。
3. **Add binding**，按下表填写：

### D1（必需）

- Type: **D1 database**
- Variable name: `DB`
- Database: 选择已创建的 D1（Workers & Pages → D1 → Create）

创建 D1 时建议名称：`edgepress`。区域跟随账号，一般无需关心。

### KV（推荐）

- Type: **KV namespace**
- Variable name: `CACHE`
- Namespace: 新建 `edgepress-cache`

KV 是最终一致性存储，EdgePress 只把它用于缓存，不作为事务数据源。没有 KV 时系统自动降级。

### R2（可选）

- Type: **R2 bucket**
- Variable name: `STORAGE`
- Bucket: 新建 `edgepress-media`

R2 默认不启用（可能涉及付款方式/订阅）。未绑定时：

- 后台媒体页显示绑定指引；
- 上传 API 返回 503 与明确错误；
- 不会出现“上传成功”的假提示。
- 主题和插件文件保存在 D1 中，不依赖 R2。

### QuickJS 插件（无需绑定）

插件运行时随 Worker 一起构建，使用预编译的 QuickJS Wasm 模块。插件源码、配置和日志都保存在 D1，**不需要**添加 Service Binding、Worker 或额外资源。

首次部署后，`migrations/0002_quickjs_plugins.sql` 会为 `plugins` 表增加 `source_code` 列；后台 **插件** 页面即可安装和管理插件。

## 绑定后必须重新部署

在 Dashboard 修改绑定后，建议触发一次 **Deploy latest** 或重新推送代码。部分界面会即时生效，但重新部署可以确保 Worker 运行版本持有新绑定。

## 设置环境变量

Worker → **Settings** → **Variables and Secrets**：

- `ENVIRONMENT`：`production`（已在 `wrangler.jsonc` 中定义）
- `SITE_URL`：可选，站点 URL；也可在后台设置页修改
- `PBKDF2_ITERATIONS`：可选，密码哈希工作因子。默认 `150000`；免费计划（10ms CPU/请求）需设为 `10000` 才能完成登录
- 不需要任何必需的 Secret

敏感值使用 **Secret**，不要使用明文变量。EdgePress 自身不保存任何第三方密钥。

## 常见绑定错误

| 现象 | 原因 | 处理 |
|---|---|---|
| 初始化页面提示 `DB` 未绑定 | 变量名不是 `DB`，或绑定未部署 | 检查大小写，重新部署 |
| `D1_ERROR: no such table` | 迁移未执行 | 刷新初始化页面，或查看系统状态中的迁移错误 |
| 媒体上传 503 | 没有 `STORAGE` | 按上文绑定 R2 |
| 缓存状态显示未绑定 | 没有 `CACHE` | 可选；绑定后重新部署 |
| 插件不触发 | 插件未启用、源码报错或超出执行预算 | 后台启用插件并查看插件日志 |
| 静态资源 404 | 构建产物未生成或被自定义 assets 配置覆盖 | 确认 `npm run build` 成功，`dist/admin/index.html` 存在 |
