# Example QuickJS Plugin

EdgePress 只使用 QuickJS 作为动态插件运行时。插件源码保存在 D1，可以直接在后台安装、修改、启用和停用，不需要部署独立 Worker。

## 使用

1. 登录 EdgePress 后台 → **插件** → **新建插件**。
2. 把 `plugin.js` 的内容粘贴进去。
3. 保存后启用插件。
4. 发布文章或提交评论，在插件卡片 → **日志** 中查看 QuickJS 输出。

## 可用能力

- `ctx.log(message)` / `ctx.warn(message)` / `ctx.error(message)`
- `ctx.config`：后台“配置”保存的 JSON
- Hook 参数 `payload`：文章/评论/用户的最小字段
- Filter `head.afterRender` / `footer.afterRender` 返回 HTML 字符串

## 限制

- 只支持同步代码，不支持 `fetch`、D1、KV、R2、Secrets。
- 单次执行有指令预算和 8MB 内存上限。
- 插件源码、配置、日志都可以在后台管理，无需重新部署 Worker。
