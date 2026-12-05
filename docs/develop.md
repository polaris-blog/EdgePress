# EdgePress — Cloudflare Native 动态博客 CMS 开发总提示词

## 一、项目概述

你是一名资深 Cloudflare Workers 工程师、全栈开发工程师、系统架构师和 UI/UX 设计师。

现在需要你从零开始设计并实现一个名为 **EdgePress** 的现代化动态博客系统。

EdgePress 是一个完全基于 Cloudflare 生态构建的 Serverless 博客 CMS，目标是提供轻量、高性能、安全、易部署、易扩展的博客系统。

它不是传统 PHP 博客程序的简单移植，而是充分利用 Cloudflare Workers、D1、KV、R2 等服务构建的原生边缘计算应用。

### 核心设计目标

- Serverless：不需要独立服务器。
- Cloudflare Native：优先使用 Cloudflare 官方服务。
- GitHub First：通过 GitHub 仓库连接 Cloudflare 完成构建和部署。
- Zero Local Deployment：用户不需要在本地执行任何部署、构建、初始化或迁移脚本。
- Dynamic CMS：支持文章、页面、分类、标签、评论、媒体等完整 CMS 功能。
- Extensible：支持主题和 JavaScript 插件扩展。
- Hot Reload：支持插件动态更新、启用、停用和重新加载。
- Modern UI：后台参考 Cloudflare Dashboard，前台参考 Cloudflare 官方主页。
- Lightweight：避免不必要的依赖和过度设计。

不要为了追求功能数量而牺牲系统稳定性和可维护性。

---

# 二、技术架构

优先采用以下技术方案，如发现 Cloudflare 平台存在兼容性限制，可以调整，但必须说明原因。

## 2.1 核心技术栈

| 模块 | 技术 |
|---|---|
| 运行环境 | Cloudflare Workers |
| 后端语言 | TypeScript |
| Web 框架 | Hono |
| 前端框架 | React |
| UI 设计系统 | Cloudflare Kumo |
| 样式 | Tailwind CSS |
| 数据库 | Cloudflare D1 |
| 缓存 | Cloudflare KV |
| 对象存储 | Cloudflare R2（可选） |
| 静态资源 | Workers Static Assets |
| 定时任务 | Workers Cron Triggers（可选） |
| 异步任务 | Cloudflare Queues（可选） |
| 部署 | Cloudflare Workers Builds / Git Integration |
| 代码托管 | GitHub |

优先使用 Cloudflare 官方 SDK 和官方维护的生态组件。

避免引入需要长期运行 Node.js 服务、独立数据库服务器或独立 Redis 服务的依赖。

## 2.2 服务架构

采用模块化、分层架构：

HTTP/API Layer
→ Controller / Route
→ Service
→ Domain
→ Repository / Provider
→ Cloudflare Infrastructure

各个模块之间通过明确的接口通信。

数据库、缓存、存储、搜索、主题、插件均应具备独立抽象层，避免业务代码直接依赖具体实现。

## 2.3 Cloudflare 服务职责

### Workers

作为整个系统的核心运行环境，负责：

- 前台博客页面渲染。
- 后台管理 API。
- 用户认证和权限验证。
- 文章及页面管理。
- 主题加载。
- 插件调度。
- SEO 处理。
- 缓存管理。
- Webhook 处理。

### D1

作为核心关系型数据库，保存：

- 用户和管理员。
- 文章和页面。
- 分类和标签。
- 评论。
- 菜单和导航。
- 系统配置。
- 主题配置。
- 插件注册信息。
- 权限和角色。
- 操作日志。
- 数据库版本和迁移记录。

必须设计合理的索引、外键约束和数据库迁移机制。

### KV

用于：

- 高频配置缓存。
- 文章缓存。
- 导航缓存。
- 主题配置缓存。
- 插件注册信息缓存。
- 访问频率限制。
- 临时数据。

KV 不能代替 D1 作为主要关系型数据库，也不能将其视为强一致性存储。

### R2（可选）

用于：

- 图片。
- 附件。
- 主题包。
- 插件包。
- 备份文件。
- 其他大型媒体资源。

**R2 必须是可选依赖。**

如果用户没有绑定 R2，系统仍然必须可以完整部署和运行。

实现 Storage Provider 抽象，允许以后扩展其他兼容对象存储的后端。

在没有 R2 时，可以使用 Workers Assets 保存随项目发布的静态资源；对于用户上传的持久化媒体，应明确提示需要配置持久化存储，不能假装 KV 可以无限替代图床。

---

# 三、部署系统：必须实现 Cloudflare Dashboard 驱动部署

这是整个项目最重要的要求之一。

**禁止将本地命令行作为用户的部署方式。**

用户不应该被要求：

- 安装 Node.js。
- 安装 pnpm 或 npm。
- 安装 Wrangler。
- 安装 Docker。
- 在本地运行 npm install。
- 在本地运行 npm run build。
- 在本地执行 wrangler deploy。
- 在本地运行数据库初始化脚本。
- 在本地执行数据库迁移。
- 手动运行任何 shell、PowerShell、Python 或 Bash 脚本来完成部署。

开发人员可以在开发环境中使用必要的工具进行开发和测试，但最终交付给用户的部署流程必须完全在 Cloudflare 平台完成。

## 3.1 部署流程

目标部署流程：

1. 用户将 EdgePress 项目 Fork 到自己的 GitHub 仓库。
2. 登录 Cloudflare Dashboard。
3. 进入 Workers & Pages。
4. 选择创建 Worker，并连接 GitHub 仓库。
5. 选择 EdgePress 仓库和对应分支。
6. 配置 Cloudflare 自动构建所需的构建命令和输出目录。
7. Cloudflare 在云端自动完成依赖安装、构建和部署。
8. 用户在 Cloudflare Dashboard 中绑定 D1 数据库。
9. 用户在 Dashboard 中绑定 KV Namespace。
10. 如果需要媒体上传，再绑定 R2 Bucket。
11. 配置必要的环境变量和 Secrets。
12. 打开部署后的域名，进入 EdgePress 初始化页面。
13. 在浏览器中完成管理员创建和系统初始化。

最终用户不需要接触命令行。

## 3.2 GitHub 自动部署

必须支持：

- GitHub 仓库连接。
- 指定分支部署。
- 推送代码自动构建。
- 推送代码自动更新 Worker。
- 构建失败时提供明确日志。
- 构建失败不能覆盖当前正常运行版本。
- 支持重新部署。
- 支持版本回滚。
- 环境变量与 Secrets 管理说明。

所有构建操作由 Cloudflare 的远程构建环境完成。

不得默认要求用户创建 GitHub Actions 来替代 Cloudflare 原生部署流程。

## 3.3 Dashboard 绑定服务

系统必须提供清晰的 Cloudflare 资源绑定文档。

至少包括：

| 资源 | 是否必需 | 用途 |
|---|---|---|
| Workers | 必需 | 应用运行环境 |
| D1 | 必需 | 主数据库 |
| KV | 推荐 | 缓存 |
| R2 | 可选 | 媒体及文件存储 |
| Cron Triggers | 可选 | 定时任务 |
| Queues | 可选 | 异步任务 |

优先使用 Cloudflare Dashboard 的绑定管理能力。

代码必须能够正确读取绑定，例如：

- `env.DB`
- `env.CACHE`
- `env.STORAGE`

具体名称可以调整，但必须统一。

当可选绑定不存在时，系统应自动采用对应的降级策略，而不是直接崩溃。

注意：

- 不要同时维护互相冲突的 Dashboard 配置和 Wrangler 配置。
- 明确配置文件与 Dashboard 绑定的优先级。
- 必须验证 Git 集成部署后绑定仍然有效。
- 如果某项配置必须写入配置文件，应在文档中明确说明，不能声称可以完全通过 Dashboard 配置。

## 3.4 浏览器初始化向导

首次部署后，用户访问网站，应进入初始化向导。

向导负责：

1. 检测 D1 绑定。
2. 检测数据库是否已经初始化。
3. 检测 KV 绑定。
4. 检测 R2 绑定。
5. 检测数据库 Schema 版本。
6. 检查必要的环境变量。
7. 创建管理员账户。
8. 设置博客名称、描述和 URL。
9. 选择默认主题。
10. 完成系统初始化。

初始化完成后必须锁定初始化入口，防止未经授权的重复初始化。

数据库初始化必须采用适合 Cloudflare Workers 的方案。

可以通过 Cloudflare Dashboard 的 D1 SQL Console 执行版本化 SQL Migration，也可以研究 Cloudflare 远程构建和部署环境支持的自动迁移方式。

无论采用哪一种方式，都不得要求用户在本地执行迁移脚本。

数据库迁移必须具备：

- 版本记录。
- 幂等性。
- 失败检测。
- 迁移前检查。
- 明确的错误提示。
- 迁移文档。

---

# 四、前台博客

前台是 EdgePress 面向访客的部分。

视觉设计参考 Cloudflare 官方主页。

我会向你提供一张 Cloudflare 官网的参考图片。

你必须认真分析图片中的：

- 页面整体布局。
- 主色调。
- 背景颜色。
- 字体和字号。
- 标题层级。
- 导航栏。
- 按钮。
- 卡片。
- 留白。
- 圆角。
- 阴影。
- 响应式布局。
- 页面滚动效果。

不要直接复制 Cloudflare 的 Logo、商标或品牌专属图形。

目标是借鉴其设计语言，而不是简单仿制。

## 4.1 首页

首页至少包括：

- 顶部导航。
- 博客 Logo。
- 博客名称。
- 主视觉区域。
- 博客简介。
- 文章列表。
- 推荐文章。
- 分类入口。
- 标签入口。
- 分页。
- 页脚。

首页必须支持主题自定义。

## 4.2 文章页面

支持：

- Markdown。
- 代码高亮。
- 代码复制。
- 图片。
- 视频嵌入。
- 表格。
- 引用。
- 数学公式（可选）。
- 文章目录。
- 阅读时间。
- 发布时间。
- 更新时间。
- 作者信息。
- 分类和标签。
- 上一篇和下一篇。
- 相关文章。
- 社交分享。
- 评论区。

文章内容必须安全渲染，防止 XSS。

## 4.3 其他页面

至少实现：

- 归档页面。
- 分类页面。
- 标签页面。
- 搜索页面。
- 关于页面。
- 独立页面。
- 404 页面。
- RSS。
- Sitemap。
- Robots.txt。

## 4.4 SEO

支持：

- 自定义 Title。
- Meta Description。
- Canonical URL。
- Open Graph。
- Twitter Card。
- JSON-LD。
- 自动 Sitemap。
- Robots.txt。
- 文章永久链接自定义。
- RSS Feed。

前台应优先采用适合搜索引擎的服务端 HTML 渲染方式，避免纯客户端 SPA 导致 SEO 不完整。

---

# 五、后台管理系统

后台是 EdgePress 的核心管理入口。

我会另外提供一张 Cloudflare Dashboard 的参考图片。

你必须以图片为主要视觉依据设计后台。

优先研究 Cloudflare 官方 Kumo 设计系统及其 React 组件。

参考：

https://github.com/cloudflare/kumo

后台必须体现 Cloudflare Dashboard 的设计风格，而不是普通的 Admin Template。

## 5.1 整体布局

建议采用：

- 左侧固定或可折叠侧边栏。
- 顶部导航栏。
- 页面标题。
- 面包屑导航。
- 内容区域。
- 数据卡片。
- 表格。
- 操作菜单。
- 右侧抽屉。
- 弹窗。

不要把所有内容放在一个页面。

避免过度居中、过大的卡片、过多渐变和不必要的装饰。

## 5.2 Dashboard 首页

显示：

- 文章总数。
- 页面总数。
- 评论总数。
- 访问量。
- 今日访问量。
- 最近文章。
- 最近评论。
- 系统运行状态。
- 数据库连接状态。
- 存储状态。
- 缓存状态。
- 插件运行状态。

统计数据必须来自真实数据，不得使用虚构的动态数据冒充实际运行状态。

## 5.3 文章管理

支持：

- 新建文章。
- 编辑文章。
- 删除文章。
- 草稿。
- 发布。
- 定时发布。
- 文章预览。
- Markdown 编辑器。
- 自动保存。
- 版本记录。
- 分类管理。
- 标签管理。
- SEO 配置。
- 特色图片。
- 批量操作。
- 搜索和筛选。

## 5.4 页面管理

支持：

- 创建独立页面。
- 修改页面。
- 删除页面。
- 页面模板选择。
- 页面发布状态。
- 自定义 URL。
- SEO 配置。

## 5.5 评论管理

支持：

- 评论审核。
- 批准。
- 拒绝。
- 删除。
- 垃圾评论管理。
- 评论回复。
- 评论通知（可选）。

## 5.6 媒体管理

支持：

- 图片上传。
- 文件上传。
- 文件预览。
- 文件删除。
- 文件搜索。
- MIME 类型检测。
- 文件大小限制。
- 图片元数据。
- 存储空间统计（仅在数据可获取时显示）。

R2 未绑定时应显示存储功能不可用及绑定指导，不得制造虚假的上传成功提示。

## 5.7 系统设置

包括：

- 网站基本设置。
- 网站 URL。
- 网站名称。
- 网站描述。
- 时区。
- 语言。
- SEO。
- 缓存。
- 存储。
- 用户与权限。
- 邮件配置（可选）。
- 评论设置。
- 文章设置。
- 永久链接。
- 安全设置。
- 数据库状态。
- 系统日志。

## 5.8 主题管理

包括：

- 已安装主题。
- 当前使用主题。
- 主题预览。
- 启用主题。
- 停用主题。
- 主题配置。
- 主题上传。
- 主题删除。
- 主题更新。
- 主题版本信息。

## 5.9 插件管理

包括：

- 已安装插件。
- 插件启用。
- 插件停用。
- 插件更新。
- 插件卸载。
- 插件配置。
- 插件日志。
- 插件权限。
- 插件运行状态。
- 插件依赖检查。
- 插件错误隔离。

---

# 六、主题系统

主题系统是 EdgePress 的重要扩展能力。

主题必须采用：

**一个 JSON 配置文件 + 若干模板文件。**

主题以 ZIP 包分发（根目录含 `theme.json`），后台上传安装，不写死在 React 页面中。

## 6.1 主题目录结构

建议：

themes/
  default/
    theme.json
    templates/
      index.html
      post.html
      page.html
      archive.html
      category.html
      tag.html
      search.html
      404.html
    assets/
      css/
      js/
      images/
    README.md

## 6.2 theme.json

主题 JSON 至少支持：

- 主题 ID。
- 主题名称。
- 主题描述。
- 作者。
- 版本。
- 最低 EdgePress 版本。
- 模板映射。
- 支持的页面类型。
- 默认配置。
- 可配置选项。
- 导航菜单配置。
- 页脚配置。
- 颜色配置。
- 字体配置。
- 布局配置。
- SEO 配置。
- 主题能力声明。

配置示例：

{
  "id": "default",
  "name": "EdgePress Default",
  "version": "1.0.0",
  "templates": {
    "index": "templates/index.html",
    "post": "templates/post.html",
    "page": "templates/page.html",
    "archive": "templates/archive.html",
    "404": "templates/404.html"
  },
  "settings": {
    "primaryColor": {
      "type": "color",
      "default": "#F48120"
    },
    "showAuthor": {
      "type": "boolean",
      "default": true
    }
  }
}

以上只是结构示例，实际 Schema 必须完善并进行校验。

## 6.3 模板引擎

实现轻量、安全的模板引擎。

建议采用 Liquid 风格的模板语法，或者经过充分验证的兼容 Workers Runtime 的模板引擎。

支持：

- 变量输出。
- 条件判断。
- 循环。
- 模板继承。
- Include。
- Filter。
- 自动 HTML 转义。
- 模板错误提示。

模板上下文应包含：

- site。
- post。
- page。
- posts。
- categories。
- tags。
- navigation。
- pagination。
- user。
- theme。
- request。

模板必须受到严格限制，不能直接访问 Worker 环境变量、数据库连接和服务器内部对象。

## 6.4 主题热切换

主题启用后不需要重新部署整个博客项目。

主题配置保存在 D1 中，主题文件通过可配置的存储 Provider 管理。

主题切换时：

1. 解压 ZIP 主题包并读取 `theme.json`。
2. 验证 JSON Schema。
3. 检查模板完整性。
4. 检查最低系统版本。
5. 生成预览。
6. 用户确认。
7. 更新当前主题。
8. 清理相关缓存。

切换失败时保留原主题。

---

# 七、JavaScript 插件系统

插件系统必须具备可扩展性、安全性和隔离能力。

插件使用 JavaScript 编写。

不允许为了实现热加载而在 Worker 中使用不受支持的动态代码执行方式。

## 7.1 插件目录结构

建议：

plugins/
  example-plugin/
    plugin.json
    index.js
    settings.json
    README.md

插件元数据示例：

{
  "id": "example-plugin",
  "name": "Example Plugin",
  "version": "1.0.0",
  "description": "Example extension",
  "author": "Developer",
  "entry": "index.js",
  "minVersion": "1.0.0",
  "permissions": [
    "posts.read"
  ],
  "hooks": [
    "post.published"
  ]
}

## 7.2 插件 API

提供统一插件 SDK。

至少支持：

### 文章相关

- post.beforeCreate
- post.afterCreate
- post.beforeUpdate
- post.afterUpdate
- post.beforeDelete
- post.afterDelete
- post.published

### 页面相关

- page.created
- page.updated
- page.deleted

### 评论相关

- comment.created
- comment.approved
- comment.deleted

### 系统相关

- system.initialized
- system.beforeRender
- system.afterRender
- system.cacheCleared

### 前台扩展

- 注册自定义路由。
- 注册页面组件或内容片段。
- 注册导航菜单。
- 注册文章内容过滤器。
- 注册 SEO 扩展。
- 注册短代码。

### 后台扩展

- 注册侧边栏菜单。
- 注册管理页面。
- 注册设置页面。
- 注册 Dashboard 卡片。

插件必须通过公开 API 访问系统能力，不能直接操作核心内部对象。

## 7.3 插件热加载架构

这是重点，必须先研究 Cloudflare 的实际能力，再确定实现方式。

优先评估：

**Cloudflare Workers for Platforms + Dispatch Namespace。**

设计思路：

1. 每个动态插件作为独立 Worker 部署。
2. 主博客 Worker 通过 Dispatch Namespace 调用插件。
3. D1 保存插件元数据、版本、状态、权限和配置。
4. 插件代码包保存在可用的持久化存储中。
5. 插件管理后台负责插件安装、更新、启用和停用。
6. 插件 Worker 更新后，主 Worker 不需要重新部署。
7. 插件注册信息更新后，清理插件相关缓存。
8. 插件出现异常时进行隔离，不能拖垮整个博客。

需要区分：

- 插件配置热更新。
- 插件启停。
- 插件代码更新。
- 插件 Worker 部署。

它们不是同一个概念。

如果采用 Dispatch Namespace，需要明确验证账户权限、产品可用性、部署 API、资源配额和计费条件。

不得假设普通 Workers 默认就拥有 Dispatch Namespace。

如果目标账户不具备所需能力，必须提供明确的降级方案：

- 允许使用构建时集成的静态插件。
- 支持独立插件 Worker 的手动部署。
- 不得将无法实现的动态 JS 执行伪装成热加载。
- 不得使用 eval 或 new Function 绕过 Workers 的运行时限制。

## 7.4 插件安全

插件系统必须采用最小权限原则。

支持：

- 插件权限声明。
- 权限审核。
- 插件独立运行。
- 请求超时。
- 执行失败隔离。
- 调用次数限制。
- 插件日志。
- 插件版本管理。
- 插件签名或完整性校验。
- 插件卸载清理。

默认安装不自动启用插件。

未经授权的插件不能直接读取所有文章、用户信息、Secrets 或数据库。

插件异常不得影响核心博客正常运行。

---

# 八、用户、认证与安全

实现完整的身份认证与权限系统。

## 8.1 用户角色

至少包括：

- Super Admin。
- Administrator。
- Editor。
- Author。
- Contributor。

权限采用 RBAC。

支持细粒度权限控制。

## 8.2 认证

支持：

- 管理员登录。
- 安全退出。
- 密码哈希。
- Session。
- Session 过期。
- 登录失败限制。
- CSRF 防护。
- XSS 防护。
- SQL 注入防护。
- 安全 Cookie。
- 权限校验。

密码必须采用适合 Workers Runtime 的安全哈希实现，不能明文保存。

## 8.3 安全原则

- 默认拒绝未授权访问。
- 管理 API 必须验证权限。
- 所有用户输入必须验证。
- 插件和主题包必须验证。
- 文件上传必须验证 MIME 和大小。
- 防止路径穿越。
- 防止 SSRF。
- 防止 XSS。
- 防止 CSRF。
- 敏感配置不得返回前端。
- Secrets 只能通过 Cloudflare 安全配置注入。

---

# 九、缓存和性能

充分利用 Cloudflare 边缘网络。

实现：

- 页面缓存。
- 文章缓存。
- API 缓存。
- 静态资源缓存。
- KV 缓存。
- Cache API。
- 缓存标签或等效失效机制。
- 缓存版本管理。

文章更新、删除、主题切换和插件变更时，应正确处理缓存失效。

需要注意 KV 的最终一致性，不得将 KV 当成事务数据库。

前台性能目标：

- 尽量减少 Worker CPU 消耗。
- 避免不必要的 D1 查询。
- 避免重复读取主题文件。
- 避免每次请求重复初始化插件。
- 合理使用 HTML 缓存。
- 减少前台 JavaScript。
- 支持移动端。
- 支持 CDN 缓存。

---

# 十、搜索系统

实现博客搜索功能。

优先考虑 D1 的全文搜索能力，例如 SQLite FTS5。

支持：

- 文章标题搜索。
- 文章正文搜索。
- 标签搜索。
- 分类搜索。
- 搜索结果分页。
- 搜索关键词高亮。
- 无结果提示。

搜索功能不能依赖外部付费搜索服务才能运行。

---

# 十一、备份和恢复

设计适合 Cloudflare 的数据备份机制。

支持：

- 数据库备份。
- 文章导出。
- 页面导出。
- 配置导出。
- 主题配置导出。
- 插件元数据导出。
- 媒体文件备份（使用 R2 时）。
- JSON 导出。
- SQL 备份文件（适当场景）。

恢复前必须进行完整性检查。

不能将 D1、KV、R2 的数据备份混为一谈。

如果没有 R2，必须明确哪些文件无法进行持久化备份。

---

# 十二、日志和监控

后台提供系统状态页面。

包括：

- Worker 请求状态。
- 数据库连接状态。
- KV 状态。
- R2 状态。
- 插件运行状态。
- 错误日志。
- 初始化日志。
- 数据库迁移记录。
- 最近部署版本。
- 最近操作记录。

对于 Cloudflare 不提供或需要额外服务才能获得的数据，不得自行编造。

---

# 十三、项目目录结构

建议采用清晰的 Monorepo 或模块化目录。

edgepress/
├── apps/
│   ├── worker/
│   │   └── src/
│   │       ├── routes/
│   │       ├── controllers/
│   │       ├── middleware/
│   │       ├── services/
│   │       ├── repositories/
│   │       ├── providers/
│   │       ├── runtime/
│   │       └── index.ts
│   ├── admin/
│   │   └── src/
│   │       ├── components/
│   │       ├── layouts/
│   │       ├── pages/
│   │       ├── hooks/
│   │       └── services/
│   └── plugin-worker/
│       └── src/
├── packages/
│   ├── shared/
│   ├── database/
│   ├── plugin-sdk/
│   ├── theme-engine/
│   ├── template-engine/
│   ├── storage/
│   └── validation/
├── migrations/
├── themes/
│   └── default/
├── plugins/
│   └── example-plugin/
├── public/
├── docs/
│   ├── INSTALL.md
│   ├── DEPLOYMENT.md
│   ├── CLOUDFLARE-BINDINGS.md
│   ├── DATABASE.md
│   ├── THEME-DEVELOPMENT.md
│   ├── PLUGIN-DEVELOPMENT.md
│   ├── SECURITY.md
│   └── TROUBLESHOOTING.md
├── README.md
├── package.json
└── 配置文件

这只是参考结构。

可以根据最终架构进行调整，但不要为了追求目录数量而过度拆分。

---

# 十四、UI/UX 实施要求

我会分别提供两张图片：

1. Cloudflare Dashboard 后台参考图片。
2. Cloudflare 官方主页前台参考图片。

必须先分析图片，再进行 UI 开发。

开发顺序：

1. 分析参考图。
2. 提取设计规范。
3. 建立设计 Token。
4. 编写 Cloudflare-DESIGN.md。
5. 实现后台基础布局。
6. 实现后台主要页面。
7. 实现前台基础布局。
8. 实现首页和文章页面。
9. 实现移动端适配。
10. 进行浏览器视觉验收。

Cloudflare-DESIGN.md 至少包括：

- Color Tokens。
- Typography。
- Spacing。
- Border Radius。
- Shadows。
- Buttons。
- Forms。
- Tables。
- Cards。
- Navigation。
- Dialogs。
- Responsive Rules。

后台优先采用 Cloudflare Kumo 的实际可用组件，不能只在 README 中声称使用了 Kumo。

如果 Kumo 与某个页面需求不兼容，可以进行合理扩展，但必须保持设计语言统一。

前后台必须具有一致的品牌视觉。

---

# 十五、开发阶段

请按照以下阶段逐步实施。

## Phase 0：技术可行性验证

首先研究 Cloudflare 官方最新文档。

重点验证：

- Workers 与 D1。
- Workers 与 KV。
- R2 可选绑定。
- GitHub 集成部署。
- Workers Static Assets。
- Kumo 组件兼容性。
- Workers 模板引擎兼容性。
- Workers for Platforms。
- Dispatch Namespace。
- 动态插件部署 API。
- D1 迁移方案。
- Cloudflare 账户权限与资源限制。

输出：

- 技术方案。
- 架构图。
- 风险清单。
- 必要账户权限。
- 可能产生费用的服务。
- 无法实现或需要降级的功能。

不要在技术验证完成前假设所有功能都可行。

## Phase 1：基础项目

实现：

- 项目结构。
- Worker 入口。
- Hono API。
- React 后台。
- Kumo UI。
- D1 Repository。
- KV Provider。
- 可选 R2 Provider。
- 初始化向导。
- GitHub 部署配置。

## Phase 2：博客核心

实现：

- 用户认证。
- RBAC。
- 文章管理。
- 页面管理。
- 分类。
- 标签。
- 评论。
- 前台 SSR。
- Markdown。
- SEO。
- RSS。
- Sitemap。

## Phase 3：主题系统

实现：

- Theme Manager。
- JSON Schema。
- 模板引擎。
- 默认主题。
- 主题配置。
- 主题预览。
- 主题切换。
- 缓存失效。

## Phase 4：插件系统

实现：

- Plugin SDK。
- Plugin Registry。
- 插件权限。
- 插件生命周期。
- 插件管理后台。
- 插件日志。
- 插件隔离。
- 动态插件 Worker。
- 热更新和版本管理。

如果动态插件能力受到 Cloudflare 产品限制，应如实报告并提供经过验证的替代方案。

## Phase 5：性能与安全

实现：

- 缓存优化。
- 安全审计。
- API 限流。
- 文件安全检查。
- 错误隔离。
- 资源降级。
- 日志监控。

## Phase 6：测试与发布

完成：

- 单元测试。
- 集成测试。
- API 测试。
- 数据库测试。
- 主题测试。
- 插件测试。
- 权限测试。
- 安全测试。
- 移动端测试。
- 浏览器视觉测试。
- Cloudflare 真实部署测试。

---

# 十六、严格验收标准

项目必须以实际可运行作为验收依据。

至少满足：

1. 能够通过 GitHub 仓库连接 Cloudflare。
2. 能够通过 Cloudflare 远程构建完成部署。
3. 不要求用户本地运行部署脚本。
4. 能够通过 Dashboard 绑定 D1。
5. 没有 R2 时仍然能够运行。
6. 没有 KV 时能够采用合理降级策略。
7. 能够完成浏览器初始化。
8. 能够创建管理员。
9. 能够发布和编辑文章。
10. 前台能够正确渲染文章。
11. SEO 页面信息正确。
12. 能够切换主题。
13. 能够修改主题 JSON 配置。
14. 能够管理插件。
15. 动态插件机制必须经过真实环境验证。
16. 插件错误不能导致整个博客崩溃。
17. 权限系统必须有效。
18. 缓存失效必须正确。
19. 数据库迁移必须可追踪。
20. 不存在明显安全漏洞。
21. 移动端布局正常。
22. UI 与提供的参考图片保持较高一致性。

---

# 十七、Agent 工作纪律

必须遵守以下规则：

### 1. 不要只输出设计方案

在完成技术分析后，必须实际创建项目、编写代码、实现功能和测试。

### 2. 不要过度询问

对于合理且非关键的技术细节，优先自行做出专业判断。

只有遇到影响整体架构的重大问题时才需要询问。

### 3. 不要虚构完成情况

禁止出现：

- 尚未实现却声称已经实现。
- 用静态数据冒充真实数据。
- 用假按钮冒充实际功能。
- 用模拟插件调用冒充真实插件运行。
- 用普通配置更新冒充 JS 代码热加载。
- 用本地测试冒充 Cloudflare 生产环境测试。

### 4. 不要忽略 Cloudflare 限制

必须以 Cloudflare 官方文档和实际运行结果为依据。

特别注意：

- Workers CPU 时间限制。
- 内存限制。
- 请求体大小限制。
- D1 限制。
- KV 一致性。
- Workers 动态代码执行限制。
- Dispatch Namespace 的权限与计费。
- Worker 与 Node.js API 的兼容差异。

### 5. 部署流程必须简单

最终用户应该只需要：

GitHub Fork → Cloudflare 连接仓库 → Dashboard 绑定资源 → 浏览器初始化。

不能要求用户为了完成部署而打开终端执行一系列命令。

### 6. 文档必须完整

必须提供：

- README。
- 部署文档。
- Cloudflare 资源绑定文档。
- 数据库初始化文档。
- 主题开发文档。
- 插件开发文档。
- 安全文档。
- 故障排查文档。

### 7. 保持项目轻量

不要为了架构复杂度引入不必要的依赖。

不需要的功能不要提前实现。

优先保证核心博客功能稳定。

---

# 十八、最终交付要求

最终交付的 EdgePress 必须包括：

- 完整项目源码。
- 完整数据库 Schema。
- 数据库迁移文件。
- 可用的默认主题。
- 可用的示例插件。
- 完整后台管理界面。
- 完整博客前台。
- Cloudflare Git 集成部署配置。
- Cloudflare 资源绑定指南。
- 浏览器初始化向导。
- 插件 SDK。
- 主题开发规范。
- 自动化测试。
- 完整部署文档。

最终 README 必须提供清晰的部署步骤。

**最重要的验收标准：一个没有本地 Node.js、没有 Wrangler、没有 Docker、没有开发环境的普通用户，只拥有 GitHub 账号和 Cloudflare 账号，也能够按照文档将 EdgePress 部署起来。**

请始终优先考虑 Cloudflare 原生能力，避免引入不必要的外部服务。

现在开始 Phase 0：技术可行性验证。完成验证后，直接进入项目实施，不要停留在架构设计阶段。