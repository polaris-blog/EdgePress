# 强制要求：深度使用 Cloudflare Kumo UI

本项目后台管理系统必须以 Cloudflare 官方 Kumo UI 作为主要 UI 组件库，而不是仅仅模仿 Kumo 的视觉风格。

官方资源：

- GitHub：https://github.com/cloudflare/kumo
- 官方文档：https://kumo-ui.com/
- 安装文档：https://kumo-ui.com/installation/
- Agent 指南：https://github.com/cloudflare/kumo/blob/main/AGENTS.md
- 设计规范：https://kumo-ui.com/colors/

## 1. 技术要求

使用：

- React
- @cloudflare/kumo
- Tailwind CSS v4
- Base UI（优先使用 Kumo 已封装组件）
- @phosphor-icons/react

安装和使用必须以官方最新文档为准，检查当前实际发布版本及 peer dependencies，不要盲目使用旧版示例。

优先使用 Kumo 官方组件及其语义化设计 Token。

## 2. 组件使用原则

开发前必须完整阅读：

1. Kumo 官方 README。
2. Kumo AGENTS.md。
3. Kumo 组件文档。
4. Kumo Colors 文档。
5. Kumo Accessibility 文档。

建立一份 `KUMO-USAGE.md`，记录项目中的组件使用规范。

原则：

- 已有 Kumo 组件时，不要重复造轮子。
- 优先使用官方封装组件。
- 只有在官方组件不能满足需求时，才使用 Base UI Primitive。
- 只有 Primitive 也不能满足时，才自行实现组件。
- 自定义组件必须遵循 Kumo 的视觉规范、交互规范和无障碍要求。

## 3. 后台必须优先使用的组件

根据实际页面需求使用以下组件：

| 场景 | Kumo 组件 |
|---|---|
| 操作按钮 | Button |
| 输入框 | Input |
| 多行输入 | InputArea |
| 表单标签 | Label |
| 下拉菜单 | Select / Dropdown |
| 对话框 | Dialog |
| 删除确认 | AlertDialog / Dialog |
| 提示消息 | Toast |
| 状态标记 | Badge |
| 信息卡片 | Layer Card |
| 数据表格 | Table |
| 左侧导航 | Sidebar |
| 面包屑 | Breadcrumbs |
| 分页 | Pagination |
| 标签页 | Tabs |
| 开关 | Switch |
| 单选框 | Radio |
| 复选框 | Checkbox |
| 日期选择 | Date Picker |
| 悬浮提示 | Tooltip |
| 搜索选择 | Autocomplete / Combobox |
| 空状态 | Empty |
| 加载状态 | Loader / Skeleton Line |
| 页面标题 | Page Header Block |
| 资源列表 | Resource List Block |

如果组件名称、导出路径或 API 已发生变化，以当前官方组件注册表和文档为准。

## 4. 强制使用 Kumo Design Tokens

禁止在后台大量使用未经规范化的 Tailwind 原始颜色。

优先使用 Kumo 语义化 Token，例如：

- `bg-kumo-base`
- `bg-kumo-elevated`
- `text-kumo-default`
- `text-kumo-subtle`
- `border-kumo-line`

具体 Token 必须通过当前版本官方文档确认。

不得为了快速开发而大量使用：

- bg-gray-100
- bg-slate-50
- text-gray-900
- text-gray-500

不要随意定义一套与 Kumo 冲突的颜色系统。

如果需要自定义颜色，应建立统一的设计 Token，并与 Kumo 语义体系保持一致。

## 5. CSS 与 Tailwind 配置

严格遵循 Kumo 官方安装说明。

如果使用 Tailwind CSS v4，正确配置 Kumo 的样式导入顺序和 `@source`，确保能够扫描 Kumo 包中的组件类名。

示意：

```css
@source "../node_modules/@cloudflare/kumo/dist/**/*.{js,jsx,ts,tsx}";
@import "@cloudflare/kumo/styles/tailwind";
@import "tailwindcss";
```

路径必须根据实际 CSS 文件位置调整。

如果使用 Kumo 浮层组件，必须正确处理应用根节点的层叠上下文，按照官方文档在应用根节点设置 `isolation: isolate`。

禁止通过不断提高 z-index 来掩盖浮层显示问题。

## 6. 图标

优先使用 `@phosphor-icons/react`。

要求：

- 图标风格统一。
- 使用合适的图标粗细。
- 导航栏使用清晰易辨认的图标。
- 按钮图标与文字保持合理间距。
- 不要混用大量不同风格的图标库。
- 不要随意使用 Emoji 代替正式 UI 图标。

## 7. 后台布局

以 Kumo 组件为基础构建完整 Dashboard。

建议：

- Sidebar：主导航。
- Breadcrumbs：页面层级。
- Page Header：页面标题及操作。
- Layer Card：信息区块。
- Table：文章、评论、插件、主题列表。
- Dialog：创建和编辑。
- Toast：操作反馈。
- Tabs：设置页面分组。
- Empty：无数据状态。
- Skeleton：加载状态。

不要把后台实现成一堆互不关联的独立卡片。

需要有统一的页面结构、导航系统、表格规范、表单规范和交互反馈。

## 8. Kumo Blocks

研究官方 Blocks。

优先评估：

- Page Header。
- Resource List。
- Delete Resource。

这些模块可以作为后台页面的基础结构，但不能不加思考地直接复制。

根据 EdgePress 的业务需求进行二次调整。

注意：Blocks 是项目拥有和维护的代码，不是运行时远程加载组件。

不得把 Kumo CLI 作为最终用户安装或部署 EdgePress 的必要步骤。

## 9. 暗色模式

后台必须支持：

- Light Mode。
- Dark Mode。
- System Mode。

遵循 Kumo 官方的 `data-mode="dark"` 主题机制。

不要使用一套与 Kumo 不兼容的 `dark:` 样式覆盖方案。

主题切换时必须保证：

- Sidebar 正常。
- Dialog 正常。
- Dropdown 正常。
- Table 正常。
- 表单正常。
- 图表正常。
- Toast 正常。

## 10. 前后台组件边界

Kumo 主要用于后台管理系统。

博客前台需要参考我提供的 Cloudflare 官方主页图片，建立独立的前台设计体系。

前台不需要强行使用 Kumo 的所有组件，也不应该让 Kumo 的默认后台组件风格限制主题系统。

前台主题必须支持独立定制颜色、字体、布局和模板。

后台则应尽可能保持 Kumo 原生设计语言。

## 11. UI 验收

完成后台后，必须进行视觉和交互验收。

至少检查：

- Sidebar 展开和折叠。
- 导航切换。
- 表格。
- 分页。
- 搜索。
- Dialog。
- Dropdown。
- Toast。
- 表单验证。
- Light/Dark 模式。
- 移动端布局。
- 键盘导航。
- 焦点状态。
- 空状态。
- 加载状态。
- 错误状态。

不得只因为页面能够显示就判定 UI 完成。

最终目标是：后台整体观感接近 Cloudflare Dashboard，底层组件、交互和设计 Token 尽可能直接采用 Cloudflare Kumo，而不是重新实现一套相似但不一致的 UI 系统。