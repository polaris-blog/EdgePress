# 备份与恢复

EdgePress 把 D1、KV、R2 的备份边界分开处理，不把三种数据混为一个“全量备份”。

| 数据 | 位置 | 备份方式 | 恢复方式 |
|---|---|---|---|
| 文章、页面、评论、分类、标签、设置 | D1 | JSON / SQL 导出 | 后台 JSON 校验恢复，或 D1 Console 导入 SQL |
| 主题包、QuickJS 插件源码 | D1 | JSON/SQL 导出 | 主题需重装；QuickJS 插件会按 id 合并恢复，新插件默认停用 |
| 插件状态（`ctx.store`） | D1 `plugin_state` | 不导出 | 恢复后插件从空状态重新开始；`ctx.cache` 本就不持久 |
| 配置缓存 | KV | 不备份（可重建） | 保存设置或清理缓存后自动重建 |
| 媒体文件 | R2 | Cloudflare Dashboard / R2 API | R2 单独恢复 |
| 用户密码、Session、Secrets | D1 / 平台 | **不导出** | 不恢复 |

## 1. 导出

后台 **设置 → 缓存与备份**：

- **下载 JSON 备份**：包含内容、设置、分类/标签、评论、主题元数据与 QuickJS 插件源码/配置。
- **下载 SQL 备份**：生成可在 Cloudflare D1 Console 中导入的 SQL 快照（不含用户与 Session）。

JSON 文件包含：

```json
{
  "generator": "EdgePress",
  "version": "1.0.0",
  "exported_at": "…",
  "integrity": {
    "algorithm": "sha-256",
    "checksum": "…",
    "source": "content-and-configuration"
  },
  "settings": {},
  "categories": [],
  "tags": [],
  "posts": [],
  "comments": [],
  "themes": [],
  "plugins": []
}
```

`integrity.checksum` 覆盖 `version`、`exported_at`、设置、分类、标签、文章、评论、主题与插件元数据。不包含 `stats` 与 `notes`，因为它们是展示信息。

SQL 文件使用 `BEGIN TRANSACTION` / `COMMIT`，包含 `INSERT OR REPLACE`、QuickJS 插件源码、标签关系、FTS 重建与内容版本更新。适合在 D1 Console 中做离线恢复或迁移。

## 2. 恢复前完整性检查

后台 **选择备份并校验** 会先调用 `/api/admin/settings/restore/validate`，检查：

1. `generator` 必须为 `EdgePress`；
2. 版本号格式与导出时间有效；
3. `integrity.algorithm` 为 `sha-256`；
4. 重新计算 SHA-256，与备份中的 `checksum` 严格一致；
5. 文章、页面、评论、分类、标签数量在安全上限内；
6. 文章 id、`type/slug` 唯一，标题、正文、状态合法；
7. 评论 id、内容、状态合法；
8. 分类/标签 slug 不重复；
9. 引用关系：缺失分类、缺失文章、媒体与新版本兼容性给出警告。

校验失败会列出错误，**不会写入任何数据**。校验通过后才显示“开始恢复”。

## 3. JSON 恢复流程

1. 先导出一份当前站点的最新备份（用于回滚）。
2. 选择历史 JSON 备份，等待完整性校验通过。
3. 阅读校验报告中的数量、校验值与警告。
4. 点击 **校验通过，开始恢复**，在确认对话框中确认。
5. 服务端再次执行同样的完整性检查，然后：
   - 恢复允许的设置项；
   - 按 slug 合并分类与标签；
   - 按 `(type, slug)` 合并文章与页面；
   - 重新渲染 Markdown → 安全 HTML、摘要、阅读时间；
   - 重建标签关联与评论父子关系；
   - 重建 FTS5 索引；
   - 递增内容版本号，清理缓存；
   - 写入 `backup.restored` 审计日志。
6. 刷新前台与后台设置页确认结果。

### JSON 恢复的保护规则

- 不覆盖 `site_initialized`、`content_version`、`active_theme`，避免把当前部署切换到不存在的主题或破坏初始化状态。
- 不恢复用户、密码、Session、Secrets。
- 不恢复主题包本体；QuickJS 插件源码会重新校验并写回，新插件默认停用，已有插件保留当前启用状态。
- 不恢复 R2 媒体文件。
- 作者统一设置为执行恢复的管理员；已有文章的浏览量保留当前值。
- 分类层级在 JSON 恢复中展平（`parent_id = NULL`）。
- 评论的作者邮箱、IP、User-Agent 不在导出中，恢复后为空。
- 评论按备份中的 id 合并；回复关系在同批次恢复后重建。
- 备份外的孤立评论会给出警告并跳过。

## 4. SQL 恢复（后台上传或 D1 Console）

适用场景：需要离线迁移、重建站点或绕过应用层批量恢复。

**方式 A：后台上传（推荐）**

1. 设置 → 缓存与备份 → **选择备份并校验**，选择 `.sql` 文件。
2. 后台会先解析并校验语句白名单（只接受 EdgePress 导出的语句形态），显示将写入的语句数与涉及表。
3. 确认后由 Worker 通过 D1 `batch` 分批执行；所有语句都是幂等写入，中途失败可修正后重新导入。
4. 导入完成后自动重建 FTS 索引并提升内容版本号，前台缓存随即失效。

**方式 B：D1 Console**

1. 在 Cloudflare Dashboard → D1 → 你的数据库 → **Console** 中执行 SQL 备份文件。
2. 目标数据库必须已经完成 EdgePress 初始化，拥有相同表结构。
3. SQL 不写入 `users` / `sessions`，因此现有管理员仍可登录。
4. 若备份中的 `active_theme` 不可用，SQL 不会覆盖该设置；导入后在后台确认主题。
5. 导入完成后，在后台 **系统状态 → 重建内容 HTML** 或 **设置 → 清理全部缓存**。

> SQL 恢复不会执行 JSON 的 SHA-256 应用层校验。上传通道只接受以 `-- EdgePress SQL backup` 开头且语句全部命中白名单的文件，因此请使用本站导出的 SQL，不要手工拼接。

## 5. R2 媒体备份

R2 文件不在 JSON/SQL 备份中。请使用：

- Cloudflare Dashboard → R2 → Bucket → 下载/复制对象；
- R2 API / S3 兼容 API；
- 自己的定期同步任务。

如果 **没有绑定 R2**，媒体上传功能不可用，也不会产生需要备份的媒体对象；主题与文章仍可完整运行。

## 6. API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/admin/settings/export` | JSON 备份 |
| GET | `/api/admin/settings/export-sql` | SQL 备份 |
| POST | `/api/admin/settings/restore/validate` | 仅校验 JSON，返回报告 |
| POST | `/api/admin/settings/restore` | 校验并恢复 JSON |
| POST | `/api/admin/settings/restore/sql/validate` | 仅校验 SQL 语句白名单 |
| POST | `/api/admin/settings/restore/sql` | 按白名单分批导入 SQL |

所有接口要求管理员权限与 CSRF Token（GET 导出只需会话）。请求体上限 12MB。

## 7. 回滚

- 恢复前导出的最新 JSON/SQL 是最直接的回滚点。
- D1 Time Travel 可把数据库恢复到某个时间点（受 Cloudflare 保留期限制）。
- R2 对象需要单独回滚。
- 恢复失败时应用层不会继续写入后续步骤；但由于 D1 不是跨多条 batch 的单一事务，建议始终先在测试站点演练，并在低峰期操作。

## 8. 建议

- 每次发布大批量内容或升级前导出一次。
- 把 JSON 与 SQL 备份保存在不同位置。
- 定期验证备份能否通过完整性校验，而不是只检查文件存在。
- 不要在公开仓库中存放包含评论作者邮箱/IP 的 D1 原始导出。
- 主题包与 R2 媒体建立单独的备份清单；QuickJS 插件源码已包含在站点备份中。
