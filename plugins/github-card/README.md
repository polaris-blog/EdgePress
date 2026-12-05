# GitHub 仓库卡片（QuickJS 插件）

把 Fuwari 风格的 GitHub 仓库卡片搬进 EdgePress：在文章正文写一行标记，前端渲染时替换成带头像、描述、Star、Fork 与语言的卡片。

```
[[github:withastro/astro]]
[[gh:facebook/react]]
```

## 安装

1. 后台 **插件 → 新建插件**。
2. 粘贴 [`plugin.js`](./plugin.js) 全文，保存。
3. 卡片插件需要联网与缓存权限，保存后会自动使用 asyncify 引擎；确认站点已绑定 `CACHE`（KV 可选，未绑定时退化为 isolate 内存缓存）。
4. 在插件卡片上点 **启用**。
5. 新建/编辑文章，正文里写 `[[github:owner/repo]]`，保存后打开文章页即可看到卡片。

## 配置（可选）

插件卡片 → **配置**，填入 JSON：

```json
{ "token": "github_pat_xxx", "cacheTtl": 1800 }
```

| 字段 | 说明 |
|---|---|
| `token` | GitHub token。未认证请求只有 60 次/小时（按出口 IP），加 token 后 5000 次/小时。配置明文存在 D1，请使用只读、细粒度的 token。 |
| `cacheTtl` | 每个仓库的缓存秒数，默认 1800，范围 60–86400。 |

## 它是怎么工作的

- 只注册了 `post.content` 过滤器，不注册任何 Hook。
- 匹配 `[[github:owner/repo]]` 后用 `ctx.fetch` 同步调用 `api.github.com/repos/{owner}/{repo}`。
- 结果写入 `ctx.cache`（键 `gh:owner/repo`），避免每次页面渲染都打 GitHub API。
- 卡片 HTML 使用内联样式，不依赖主题 CSS；深色模式用 `currentColor` 与半透明边框自适应。
- 插件只接受 `[A-Za-z0-9_.-]` 的 owner/repo，描述、语言、仓库名都经过 HTML 转义，防止仓库描述注入脚本。
- API 失败或仓库不存在时降级为一条普通链接卡片，并写一条 `warn` 日志，不影响页面渲染。

## 注意

- 页面 HTML 会被 Cache API 缓存，卡片数据最长 `cacheTtl` 内不会刷新；想立即刷新可在后台清理缓存。
- 首次渲染（缓存未命中）会有一次 GitHub API 等待，之后 30 分钟内直接命中缓存。
- 卡片样式写死在插件源码里。想调整圆角、间距或隐藏 Star/Fork，直接编辑 `buildCard()` 里的 `style` 字符串后保存即可（不需要重新部署）。
- 该插件只负责渲染，不会把卡片写入文章正文；正文里保留标记，换主题/停用插件后仍可读。
