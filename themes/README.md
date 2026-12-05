# 主题目录

每个子目录是一个主题：

```
default/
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
└── assets/
    └── style.css
```

内置主题在构建时由 `src/worker/theme/builtin.ts` 打包进 Worker，并在初始化时写入 D1。后台上传主题时使用 **ZIP 主题包**，即把 `theme.json`、`templates/` 与 `assets/` 直接压缩成 `.zip`。

> **修改内置主题必须同时提升 `theme.json` 的 `version`。**
> 已安装的站点在 D1 里保存着主题文件副本，`syncBuiltinThemes()` 只在版本号变化时重新写入。
> 只改 HTML/CSS 而不改版本号，线上站点不会更新（本地新装可以，因为它直接读取打包文件）。

## 生成主题包（开发者工具）

```bash
node scripts/pack-theme.mjs themes/default dist/default.zip
```

然后在后台 **主题 → 安装主题** 上传该 ZIP。也可以直接用系统压缩工具把主题目录内容压成 ZIP（根目录含 `theme.json`，或只打包一层主题目录）。主题包只包含文本文件，不包含图片二进制；文本总大小限制 600KB，ZIP 压缩后不超过 5MB。

## 文档

- 模板语法、上下文、过滤器、上传校验：[docs/THEME-DEVELOPMENT.md](../docs/THEME-DEVELOPMENT.md)
- 设计 Token：[docs/CLOUDFLARE-DESIGN.md](../docs/CLOUDFLARE-DESIGN.md)

## 新增内置主题

1. 新建 `themes/my-theme/`，包含 `theme.json`、模板与 CSS。
2. 在 `src/worker/theme/builtin.ts` 导入文件，构造 `ThemePackage`，加入 `BUILTIN_THEMES`。
3. 运行 `npm run check` 与 `npm test`。
4. 初始化或后台“重装内置主题”后可见。
