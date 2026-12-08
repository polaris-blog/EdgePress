import type { SiteSettings } from "./types";

export const SETTINGS_DEFAULTS: SiteSettings = {
  site_initialized: false,
  site_title: "EdgePress",
  site_description: "在 Cloudflare 边缘网络上运行的现代动态博客。",
  site_url: "",
  site_footer_text: "Powered by EdgePress — built on Cloudflare Workers.",
  timezone: "Asia/Shanghai",
  language: "zh-CN",
  posts_per_page: 8,
  active_theme: "default",
  comments_enabled: true,
  comments_require_approval: true,
  seo_title_suffix: "",
  seo_default_description: "一个运行在 Cloudflare 边缘网络上的现代化动态博客系统。",
  seo_keywords: "EdgePress, Cloudflare, Workers, Blog",
  og_image: "",
  site_favicon: "",
  stats_enabled: true,
  cache_enabled: true,
  permalink_pattern: "/post/{slug}",
  content_version: "1",
  menu_json: [
    { label: "首页", url: "/" },
    { label: "归档", url: "/archive" },
    { label: "分类", url: "/categories" },
    { label: "标签", url: "/tags" },
  ],
};

export const SETTINGS_META: {
  key: keyof SiteSettings;
  label: string;
  group: "general" | "reading" | "comments" | "seo" | "cache";
  type: "text" | "textarea" | "number" | "boolean" | "json" | "image";
  hint?: string;
}[] = [
  { key: "site_title", label: "站点名称", group: "general", type: "text" },
  { key: "site_description", label: "站点描述", group: "general", type: "textarea" },
  { key: "site_url", label: "站点 URL", group: "general", type: "text", hint: "例如 https://blog.example.com，用于 Sitemap、RSS 与 Canonical。" },
  { key: "site_footer_text", label: "页脚文字", group: "general", type: "text" },
  { key: "timezone", label: "时区", group: "general", type: "text" },
  { key: "language", label: "语言", group: "general", type: "text" },
  {
    key: "site_favicon",
    label: "站点图标",
    group: "general",
    type: "image",
    hint: "浏览器标签页、收藏卡片与主题头部使用。留空使用 /favicon.svg，建议 512×512 的 PNG/SVG。首页横幅在「主题 → 配置」中设置。",
  },
  { key: "posts_per_page", label: "每页文章数", group: "reading", type: "number" },
  { key: "permalink_pattern", label: "永久链接结构", group: "reading", type: "text", hint: "必须形如 /post/{slug}，前缀可自定义但需避开系统路径。" },
  {
    key: "stats_enabled",
    label: "访问统计",
    group: "general",
    type: "boolean",
    hint: "关闭后不再记录页面浏览与文章阅读数，可显著减少 D1 每日写入量（免费计划的主要配额）。",
  },
  { key: "comments_enabled", label: "启用评论", group: "comments", type: "boolean" },
  { key: "comments_require_approval", label: "评论需要审核", group: "comments", type: "boolean" },
  { key: "seo_title_suffix", label: "标题后缀", group: "seo", type: "text" },
  { key: "seo_default_description", label: "默认 Meta Description", group: "seo", type: "textarea" },
  { key: "seo_keywords", label: "默认关键词", group: "seo", type: "text" },
  { key: "og_image", label: "默认社交图片", group: "seo", type: "text" },
  { key: "cache_enabled", label: "启用前台页面缓存", group: "cache", type: "boolean" },
];
