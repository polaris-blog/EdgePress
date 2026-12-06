import type { PluginManifest } from "./types";

/**
 * Example QuickJS plugin. The source is stored in D1 and can be edited from
 * the admin without redeploying the Worker.
 */
export const EXAMPLE_PLUGIN_SOURCE = `// EdgePress QuickJS plugin example
// 可用 API：ctx.log / ctx.warn / ctx.error、ctx.config、payload
// 联网：清单声明 permissions: ["net:*"] 后可用 ctx.fetch（同步返回，不要 await）
plugin({
  id: "example-plugin",
  name: "Example Plugin",
  version: "1.0.0",
  description: "演示 QuickJS 插件：记录文章发布与评论事件，并向页面注入一条 meta 标记。",
  author: "EdgePress",
  permissions: ["posts.read", "comments.read"],
  settings: {
    showBadge: {
      type: "boolean",
      label: "注入 meta 标记",
      default: true,
      description: "关闭后不再向页面 head 追加 edgepress-plugin 标记。"
    }
  },
  defaults: { showBadge: true },
  hooks: {
    "post.published": (ctx, payload) => {
      ctx.log("post.published 已触发：" + (payload.post ? payload.post.title : ""));
    },
    "comment.created": (ctx, payload) => {
      var comment = payload.comment || {};
      ctx.log("收到新评论：" + (comment.author_name || "匿名"));
    },
    "system.initialized": (ctx) => {
      ctx.log("EdgePress 初始化完成，QuickJS 示例插件已就绪。");
    }
  },
  filters: {
    "head.afterRender": (ctx, html, payload) => {
      if (ctx.config && ctx.config.showBadge === false) return html;
      return html + '\\n<meta name="edgepress-plugin" content="example-plugin">';
    }
  }
});
`;

export const EXAMPLE_PLUGIN_MANIFEST: PluginManifest = {
  id: "example-plugin",
  name: "Example Plugin",
  version: "1.0.0",
  description: "演示 QuickJS 插件：记录文章发布与评论事件，并向页面注入一条 meta 标记。",
  author: "EdgePress",
  entry: "quickjs",
  minVersion: "1.0.0",
  permissions: ["posts.read", "comments.read"],
  hooks: ["post.published", "comment.created", "system.initialized"],
  filters: ["head.afterRender"],
  settings: {
    showBadge: {
      type: "boolean",
      label: "注入 meta 标记",
      default: true,
      description: "关闭后不再向页面 head 追加 edgepress-plugin 标记。",
    },
  },
  defaults: { showBadge: true },
};
