# 主题开发

EdgePress 的主题 = **一个 `theme.json` 清单 + 若干模板 + 静态资源**。主题不写死在 React 页面中，切换主题不需要重新部署 Worker。

## 目录结构

```
themes/default/
├── theme.json
├── templates/
│   ├── layout.html
│   ├── index.html
│   ├── post.html
│   ├── page.html
│   ├── archive.html
│   ├── category.html
│   ├── tag.html
│   ├── search.html
│   ├── categories.html
│   ├── tags.html
│   ├── 404.html
│   └── partials/
│       ├── header.html
│       ├── footer.html
│       ├── post-card.html
│       ├── pagination.html
│       └── comments.html
└── assets/
    └── style.css
```

内置主题位于 `themes/default` 与 `themes/paper`。构建时，模板与 CSS 通过 Wrangler 的 Text 规则打包进 Worker，并在初始化时写入 D1 的 `themes` 表。

## theme.json

```json
{
  "id": "my-theme",
  "name": "My Theme",
  "version": "1.0.0",
  "description": "主题说明",
  "author": "Your Name",
  "homepage": "https://example.com",
  "minVersion": "1.0.0",
  "templates": {
    "index": "templates/index.html",
    "post": "templates/post.html",
    "page": "templates/page.html",
    "archive": "templates/archive.html",
    "category": "templates/category.html",
    "tag": "templates/tag.html",
    "search": "templates/search.html",
    "categories": "templates/categories.html",
    "tags": "templates/tags.html",
    "404": "templates/404.html"
  },
  "settings": {
    "primaryColor": { "type": "color", "label": "主色", "default": "#f6821f" },
    "showAuthor": { "type": "boolean", "label": "显示作者", "default": true }
  },
  "defaults": { "primaryColor": "#f6821f", "showAuthor": true },
  "cssVarMap": { "primaryColor": "--my-primary" },
  "capabilities": ["posts", "pages", "comments", "rss", "sitemap"]
}
```

- `templates` 的逻辑名会被渲染器使用；`index` 必需。
- `settings` 决定后台主题配置弹窗的控件（`color` / `boolean` / `text` / `number` / `select`）。
- `defaults` 是配置默认值。
- `cssVarMap` 把颜色配置映射到 CSS 变量，保存后由 `/theme.css` 与页面内联样式注入。
- `capabilities` 仅作声明与展示，不会强制执行。
- 缺少 `category` / `tag` / `search` 等模板时会回退到 `archive` 或 `index`。

## 上传安装（无需 R2）

后台 **主题 → 安装主题** 接受一个 **ZIP 主题包**：

```
my-theme.zip
├── theme.json
├── templates/
│   ├── layout.html
│   └── index.html
└── assets/
    └── style.css
```

- ZIP 根目录可以直接是上述文件；也支持只打包一层主题目录（`my-theme/theme.json` 等），安装时会自动去掉该前缀。
- 只接受文本文件（UTF-8 的 HTML/CSS/JS/JSON）；图片等二进制请放在 `/static/` 或媒体库，不要在主题包里携带。
- `__MACOSX/`、`.DS_Store` 等系统附加文件会被忽略。

开发时可直接用脚本打包：

```bash
node scripts/pack-theme.mjs themes/my-theme dist/my-theme.zip
```

安装时校验：

- ZIP 结构完整（stored / deflate），压缩包 ≤ 5MB、解压后 ≤ 4MB、条目 ≤ 400
- `theme.json` 为合法 JSON 对象，`id` 2–40 位字母/数字/`-`/`_`
- 必须提供 `index` 且映射文件存在
- 文件为 UTF-8 文本，总大小 ≤ 600KB
- 路径不能包含 `..`、空段或以 `/` 开头
- 设置项类型合法

安装后默认**停用**，需要在后台手动启用。启用会验证模板完整性、清理缓存并递增内容版本号。

## 模板语法

模板引擎是自研的解释器，不使用 `eval`，支持：

| 语法 | 说明 |
|---|---|
| `{{ value }}` | 输出，自动 HTML 转义 |
| `{{{ html }}}` | 原样输出（仅用于已清洗的正文、JSON-LD、CSS 变量） |
| `{{ value \| safe }}` | 标记为安全（等价于原样输出） |
| `{% if x %}…{% elif y %}…{% else %}…{% endif %}` | 条件 |
| `{% for post in posts %}…{% else %}…{% endfor %}` | 循环，支持 `loop.index` / `index0` / `first` / `last` / `length` |
| `{% include "templates/partials/x.html" %}` | 包含 |
| `{% extends "templates/layout.html" %}` + `{% block name %}` | 继承与块覆盖 |
| `{% set name = expr %}` | 局部变量 |
| `{% raw %}…{% endraw %}` | 原样输出标签 |

表达式支持：点路径、字符串/数字/布尔/null、`== != > < >= <=`、`and or not`、`in`、加减、括号、`[index]`。

过滤器：`default`、`upper`、`lower`、`length`、`truncate`、`date`、`datetime`、`join`、`urlencode`、`slice`、`replace`、`strip_html`、`json`、`safe`、`escape`。

### 模板上下文

| 变量 | 内容 |
|---|---|
| `site` | 标题、描述、URL、语言、菜单、页脚、文章/分类/访问总数、年份 |
| `site.favicon` | 后台「站点图标」配置的绝对 URL；为空时回退 `/favicon.svg` |
| `theme.settings.heroImages` | 主题配置里的首页横幅图片数组。内置主题的行为是：**空数组显示默认 Hero，有图则用横幅替换 Hero**；1 张为静态横幅，2 张以上由 `public/static/site.js` 的 `data-hero-carousel` 轮播 |
| `meta` | title、description、keywords、canonical、ogImage、robots、jsonLd（已转义的 `<script>` 字符串） |
| `theme` | id、name、version、settings/config、CSS 变量、styleUrl |
| `request` | path、origin、query |
| `posts` | 列表页文章数组（含 `url`、`tags`、`reading_time`、`views`） |
| `post` | 文章详情（`content_html` 已清洗，可用 `{{{ }}}` 输出；`toc`） |
| `page` | 独立页面详情 |
| `prev_post` / `next_post` / `related` | 相邻与相关文章 |
| `categories` / `tags` | 分类与标签（含 `post_count`） |
| `pagination` | page、totalPages、prevUrl、nextUrl、pages[] |
| `comments` / `comment_count` / `comments_enabled` | 评论树（最多两层展示）与状态 |
| `archive` | 归档分组（archive 模板） |
| `q` / `results` / `search_count` | 搜索 |
| `extraHead` / `extraFooter` | 插件过滤器注入点（原样输出） |

模板**不能**访问 `env`、D1、KV、R2、Secrets 或任意服务器对象。

## 安全

- Markdown 在保存时由 `renderMarkdown()` 使用 sanitize-html 清洗，主题只负责布局。
- 模板变量默认转义；只有明确的原样输出才会注入 HTML。
- 主题安装仅开放给管理员；仍建议审查第三方模板中的 `{{{ }}}` 使用。
- 不允许主题执行 JavaScript 服务端代码。

## 热切换与缓存

1. 后台启用主题 → 校验 → 更新 `themes.status` 与 `settings.active_theme`。
2. 清理 KV 主题缓存与内存模板缓存，递增内容版本号。
3. 前台下一次请求使用新主题；页面 Cache API 的键包含主题版本与内容版本，旧缓存自然失效。
4. 修改主题 `version` 后重新安装，可让所有节点使用新的 CSS。

主题配置修改同样即时生效。**修改主题文件本身**需要重新部署 Worker（内置主题）或重新安装主题包（后台上传），这是有意的边界：不伪造远程文件热更新。

## 自定义 CSS 与静态资源

- 主题主 CSS 放在 `assets/style.css`，由 `/theme.css` 返回，带 10 分钟缓存。
- 主题可以引用公开静态资源（`/static/...`），但不应依赖 Worker 内部路径。
- 后台只展示与主题业务有关的配置，不把 Kumo 组件暴露给前台主题。

## 本地预览

```bash
npm run build
npx wrangler dev --config wrangler.dev.jsonc
```

在后台主题页切换主题或修改颜色，刷新前台即可看到效果。模板错误会返回 500 页面并显示错误信息（不泄露堆栈给访客之外的敏感数据）。

## 发布检查清单

- [ ] `theme.json` 通过校验
- [ ] 所有映射模板存在，`index` 可渲染
- [ ] 移动端（375px / 768px / 1440px）布局正常
- [ ] 无未转义的用户输入（除 `content_html` 等已清洗内容）
- [ ] 文章、页面、分类、标签、搜索、404 均可渲染
- [ ] 主题配置保存后前台颜色/选项生效
- [ ] `version` 已递增
