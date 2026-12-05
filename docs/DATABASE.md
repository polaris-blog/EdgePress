# 数据库与迁移

EdgePress 使用 Cloudflare D1（SQLite）。所有表结构、索引与全文索引都在版本化迁移中定义。

## 表结构

| 表 | 用途 | 关键约束/索引 |
|---|---|---|
| `users` | 管理员与作者 | `username`、`email` 唯一；角色 CHECK |
| `sessions` | 登录会话 | `token_hash` 唯一；按 `user_id`、`expires_at` 索引 |
| `categories` | 分类 | `slug` 唯一 |
| `tags` | 标签 | `slug` 唯一 |
| `posts` | 文章与页面（`type` 区分） | `(type, slug)` 唯一；状态/时间索引；外键到用户、分类 |
| `post_tags` | 文章-标签多对多 | 复合主键，级联删除 |
| `post_revisions` | 版本记录 | 每个文章保留最近 20 个版本 |
| `comments` | 评论 | 外键到文章与父评论；`status` 审核状态 |
| `media` | 媒体元数据 | `storage_key` 唯一；文件本体在 R2 |
| `settings` | 站点配置（JSON 值） | `key` 主键 |
| `themes` | 主题清单与配置 | `package_json` 保存完整主题包 |
| `plugin_state` | 插件键值状态（`ctx.store`） | 主键 `(plugin_id, key)`，卸载插件时删除 |
| `plugins` | QuickJS 插件清单、源码、状态、配置 | `manifest_json`、`source_code` |
| `plugin_logs` | 插件日志 | 按插件与时间索引 |
| `audit_logs` | 操作审计 | 按时间索引 |
| `stats_daily` | 每日页面访问 | `(date, path)` 主键，真实访问累计 |
| `rate_limits` | 登录/评论/初始化限流 | `key` 主键 + 过期时间 |
| `_edgepress_migrations` | 迁移记录 | `id` 主键 |
| `posts_fts` | FTS5 全文索引 | 标题/正文/摘要/标签 |

### 为什么文章与页面共用 `posts`

页面与文章拥有几乎相同的字段（标题、正文、SEO、状态、发布时间），共用一张表可以复用仓储、搜索、版本和 SEO 逻辑，同时用 `type` 与 `(type, slug)` 唯一索引区分。页面 URL 为 `/{slug}`，文章默认 `/post/{slug}`。

### 全文搜索

- `posts_fts` 使用 SQLite FTS5（`unicode61` tokenizer）。
- 保存文章时同步重建对应 rowid 的索引。
- 英文/数字查询使用 `MATCH` + `bm25()` 排序。
- 中文查询（unicode61 不做分词）自动改用 `LIKE` 模糊匹配，保证可用性。
- 搜索结果关键词在服务端高亮（`<mark>`），HTML 已转义。

### 访问统计

前台页面请求会通过 `waitUntil` 写入 `stats_daily`，不阻塞渲染。后台“今日访问 / 累计访问”直接读取该表，不使用虚构数据。

---

## 迁移机制

### 自动执行

Worker 在每个实例的首次请求中调用 `ensureSchema()`：

1. 检查 `_edgepress_migrations` 是否存在；
2. 不存在 → 按顺序执行全部迁移（当前为 `0001`、`0002`），写入迁移记录；
3. 存在 → 找出未登记的迁移，逐个执行并登记；
4. 使用语句切分 + `D1.batch()` 执行，避免 `exec()` 对多行 DDL 的解析问题；
5. 实例内通过内存标记避免重复检查。

因此用户不需要运行任何本地命令。迁移失败会在初始化向导与后台系统状态中显示。

### 幂等性

- 所有 DDL 使用 `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`。
- 迁移记录写入使用 `INSERT OR IGNORE`。
- 多个 isolate 并发首次请求时，重复执行的 DDL 不会破坏结构。

### 添加新迁移

1. 新建 `migrations/0003_add_something.sql`。
2. 在 `src/worker/services/migrations.ts` 的 `MIGRATIONS` 数组登记：

```ts
export const MIGRATIONS: Migration[] = [
  { id: "0001", name: "initial_schema", sql: initSql },
  { id: "0002", name: "quickjs_plugins", sql: quickjsPluginsSql },
  { id: "0003", name: "add_something", sql: addSomethingSql },
];
```

`0002_quickjs_plugins.sql` 为插件表增加 `source_code` 列；QuickJS 插件源码保存在该列。

3. 在 `src/worker/types.d.ts`（或 `modules.d.ts`）已有 `*.sql` 声明，直接 `import` 即可。
4. 新 SQL 必须幂等（`IF NOT EXISTS`、`ADD COLUMN` 需先判断，SQLite 不支持 `ADD COLUMN IF NOT EXISTS`；可用新表或包一层重建逻辑）。
5. 部署后，后台 **系统状态 → 数据库迁移** 可确认版本。

### 手动兜底（仅当自动迁移失败）

可以在 Cloudflare Dashboard → D1 → 你的数据库 → **Console** 中粘贴 `migrations/0001_init.sql` 执行，然后：

```sql
INSERT OR IGNORE INTO _edgepress_migrations (id, name, applied_at)
VALUES ('0001', 'initial_schema', '2025-01-01T00:00:00.000Z');
```

这是浏览器内的兜底方案，仍不需要本地 CLI。

### 重置（开发/测试）

D1 数据删除后，重新访问初始化页面即可重建结构。生产环境请务必先导出备份。初始化入口在完成后会锁定；重置需要清空 `users` 与 `settings` 中的 `site_initialized`，或删除数据库后重新绑定。

---

## 数据备份

后台 **设置 → 缓存与备份** 可下载：

- **JSON 备份**：设置、分类、标签、文章/页面（Markdown、HTML、SEO、标签关系）、评论、主题与插件元数据，带 SHA-256 完整性校验值。
- **SQL 备份**：可在 Cloudflare D1 Console 中导入的 `INSERT OR REPLACE` 快照，并重建 FTS 索引。

JSON 恢复前会重新计算校验值、验证结构与数量；校验通过后按 `(type, slug)` 合并内容。SQL 恢复适合离线迁移，但不会执行应用层完整性检查。

**不包含**：用户密码、Session、Secrets、R2 媒体文件本体；主题包与插件包本体也不包含。R2 需通过 Dashboard / API 单独备份。

完整流程、保护规则与回滚建议见 [BACKUP-RESTORE.md](BACKUP-RESTORE.md)。

---

## D1 限制与注意事项

- 单次查询返回行数、绑定参数数量、SQL 长度均有限制；EdgePress 列表均分页，导出限制在 5000 条以内。
- D1 是 SQLite，不是 MySQL/Postgres；不要期待存储过程或复杂权限。
- 外键默认启用；删除文章会级联删除评论、标签关联与版本。
- KV 具有最终一致性，不能替代 D1 做事务数据。
- 定时发布依赖 Cron Triggers（`17 * * * *`，见 `wrangler.jsonc`），也可以在后台点击“发布到期文章”立即执行。
