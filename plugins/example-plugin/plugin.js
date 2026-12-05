// EdgePress QuickJS plugin example
// Paste this file into the admin: Plugins -> New plugin.
plugin({
  id: "example-plugin",
  name: "Example Plugin",
  version: "1.0.0",
  description: "演示 QuickJS 插件：记录文章发布与评论事件，并向页面注入一条 meta 标记。",
  author: "EdgePress",
  permissions: ["posts.read", "comments.read"],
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
      return html + '\n<meta name="edgepress-plugin" content="example-plugin">';
    }
  }
});
