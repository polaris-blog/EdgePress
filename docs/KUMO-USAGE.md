# Kumo 使用规范（EdgePress 后台）

本项目后台以 **Cloudflare 官方 Kumo** 作为组件库，不是“模仿 Kumo 风格”。

- 版本：`@cloudflare/kumo@2.19.1`（本项目锁定的实际安装版本）
- React：19
- Tailwind CSS：v4
- 图标：`@phosphor-icons/react@2.1.x`
- Peer dependency：Kumo 2.19 要求 `zod@^4`（项目已使用 zod 4）

---

## 1. 样式导入顺序

`src/admin/app.css`：

```css
@source "../../node_modules/@cloudflare/kumo/dist/**/*.{js,jsx,ts,tsx}";
@import "@cloudflare/kumo/styles/tailwind";
@import "tailwindcss";
```

顺序与 Kumo 官方 README 一致：Kumo 的 `@theme` Token 必须先注册，Tailwind 才能生成对应的语义类。`@source` 让 Tailwind 扫描 `node_modules` 中的 Kumo 组件类，否则 Dialog/浮层会缺失样式。

应用根节点设置 `isolation: isolate`（`#root`），保证 Kumo Portal 的层叠上下文正确。没有使用“不断提高 z-index”的做法。

## 2. Design Token

后台禁止直接使用 `bg-gray-*` / `text-slate-*` 等原始颜色。实际使用的 Kumo 语义 Token：

- 背景：`bg-kumo-canvas`、`bg-kumo-base`、`bg-kumo-elevated`、`bg-kumo-recessed`、`bg-kumo-tint`、`bg-kumo-control`
- 文本：`text-kumo-default`、`text-kumo-strong`、`text-kumo-subtle`、`text-kumo-inactive`、`text-kumo-brand`、`text-kumo-link`、`text-kumo-danger/success/warning`
- 边框/焦点：`border-kumo-line`、`border-kumo-fill-hover`、`ring-kumo-focus`、`ring-kumo-brand`

**品牌色覆盖**：Kumo 默认 primary 为蓝色；EdgePress 与前台 Cloudflare 橙一致，在 `app.css` 中仅覆盖：

```css
:root,
[data-mode="dark"] {
  --color-kumo-brand: #f6821f;
  --color-kumo-brand-hover: #e06f12;
  --color-kumo-focus: #f6821f;
}
```

这是对 Kumo 语义 Token 的统一覆盖，不是另建一套颜色系统。Switch 的选中态仍使用 Kumo 内置蓝色（组件内部硬编码），保留其原生语义。

## 3. 实际使用的组件

| 场景 | 组件 | 使用位置 |
|---|---|---|
| 按钮 | `Button` | 全局、登录、编辑器、设置 |
| 输入 | `Input`、`InputArea` | 表单、搜索、Markdown 编辑 |
| 标签/帮助 | `Field`（通过 Input 的 label/description）、`Label` | 表单 |
| 下拉 | `Select`、`DropdownMenu` | 状态筛选、行内操作、账户菜单、外观切换 |
| 对话框 | `Dialog` + `Dialog.Title/Description` | 分类/标签/用户/回复/主题配置 |
| 确认删除 | `Dialog`（`ConfirmDialog` 封装） | 文章、评论、媒体、用户 |
| 提示 | `Toasty` + `useKumoToastManager` | 所有保存/删除操作 |
| 状态 | `Badge` | 发布状态、角色、绑定状态 |
| 卡片 | `LayerCard` | 统计卡片、表单区块、列表容器 |
| 表格 | `Table` + `CheckHead/CheckCell` + `DropdownMenu` | 文章、页面、评论、用户、系统 |
| 侧边栏 | `Sidebar.Provider/Sidebar/Group/MenuButton/Trigger` | `AppShell` |
| 面包屑 | `Breadcrumbs` | 页面标题区、顶栏 |
| 分页 | `Pagination` | 文章、评论、媒体 |
| 标签页 | `Tabs` | 设置、评论筛选、编辑器 Markdown/预览 |
| 开关 | `Switch` | 精选、允许评论、设置、插件启停 |
| 复选 | `Checkbox`、`Table.CheckHead/CheckCell` | 初始化确认、批量选择 |
| 标签输入 | `TagInput` | 文章标签 |
| 空状态 | `Empty` | 列表为空 |
| 加载 | `Loader`、`SkeletonLine` | 页面与表格加载 |
| 提示条 | `Banner` | 错误、绑定说明、插件运行时 |
| 图标 | `@phosphor-icons/react` | 全局，统一 regular 风格 |

### 未使用或部分使用

- **Date Picker**：发布时间需要“日期 + 时间”，Kumo DatePicker 当前为日期选择；编辑器使用原生 `datetime-local`，并套用 `border-kumo-line`、`bg-kumo-control`、`ring-kumo-focus`，保持视觉一致。这是唯一有意偏离组件清单的地方。
- **Tooltip**：侧边栏折叠提示使用 `Sidebar.MenuButton` 的 `tooltip` 属性；其余文案直接展示，没有额外悬浮提示。
- **Radio / Autocomplete / Combobox / CommandPalette**：当前业务没有对应场景，没有为了“用组件”而硬加。
- **Kumo Blocks（Page Header / Resource List / Delete Resource）**：已评估，但 Blocks 属于需要复制进项目并维护的代码；本项目用 Kumo 基础组件组合了更贴合业务的 PageHeader、列表工具栏与删除确认。没有把 Kumo CLI 作为部署步骤。
- **Chart**：Dashboard 访问趋势使用轻量 CSS 柱状图，避免为单个图表引入 ECharts 体积；数据来自真实 `stats_daily`。

## 4. 布局

- `Sidebar.Provider` + `Sidebar`，支持展开/折叠（icon 模式）与移动端 offcanvas。
- 顶栏包含 Sidebar trigger、面包屑、站点入口、账户菜单。
- 页面内容最大宽度 1280px，桌面 24–32px 内边距，移动端 16px。
- 页面结构固定：`PageHeader` → 工具栏/筛选 → 数据卡片/表格 → 分页。
- 后台不是“一堆独立卡片”：列表、表单、设置都共用相同的 Header、间距、表格和反馈模式。

## 5. 暗色模式

- 通过 `document.documentElement[data-mode="dark"]` 切换，Kumo 使用 `light-dark()` 与 `color-scheme`。
- 入口 HTML 内联脚本在首帧前读取 `localStorage.ep-mode`，避免闪烁。
- 支持 Light / Dark / System；默认 Dark（与 Cloudflare Dashboard 参考图一致），可切换。
- 所有页面在两种模式下验收：Sidebar、Table、Dialog、Dropdown、Toast、表单、图表均正常。
- 没有使用与 Kumo 不兼容的 `dark:` 覆盖方案。

## 6. 图标

- 统一使用 `@phosphor-icons/react`，常规 14–20px，少量 40px 空状态图标。
- 按钮图标与文字间距由 `Button` 的 `icon` 属性控制。
- 不使用 Emoji 代替 UI 图标。

## 7. 无障碍与交互

- 所有输入都有可见 Label 或 `aria-label`；图标按钮有 `aria-label`。
- Dialog 使用 Base UI 的焦点管理；Esc 关闭由组件提供。
- 表格选择使用 Kumo CheckHead/CheckCell，支持 indeterminate。
- Toast 使用 Kumo 的 live region。
- 链接与按钮可键盘聚焦，焦点环使用 `ring-kumo-focus`。
- 删除操作必须经过确认对话框。

## 8. 组件使用原则（团队约定）

1. Kumo 有封装组件时，禁止自己造轮子。
2. 需要自定义样式时，只覆盖布局与 Token，不复制组件内部结构。
3. 不新增原始色板；新增颜色必须先确认 Kumo Token 是否满足。
4. 浮层问题通过 `isolation`/Portal 解决，不靠 z-index。
5. 新页面必须包含空状态、加载状态、错误状态。
6. 每次 UI 变更至少检查 Light/Dark 与 375px 宽度。

## 9. 已知限制

- Kumo 的 Switch 选中色为内置蓝色，未覆盖。
- Kumo 的 DatePicker 不覆盖时间选择，编辑器使用原生控件。
- 后台 JS 包约 1MB（Kumo + Base UI + 图标），gzip 后约 300KB；后续可按路由懒加载优化。
- Kumo 的样式与组件版本绑定；升级前需阅读 CHANGELOG 并回归验收。
