// EdgePress plugin: GitHub repository cards (Fuwari style)
// Paste this file into the admin: Plugins -> New plugin.
//
// In an article body write one of:
//   [[github:withastro/astro]]
//   [[gh:facebook/react]]
// and the post.content filter replaces it with a repository card.
//
// Optional config (admin -> Plugins -> Configure):
//   { "token": "github_pat_...", "cacheTtl": 1800 }
// A token raises the GitHub API limit from 60/h to 5000/h; it is stored in D1
// as plain text, so use a fine-grained, read-only token.
plugin({
  id: "github-card",
  name: "GitHub 仓库卡片",
  version: "1.0.0",
  description: "把正文中的 [[github:owner/repo]] 渲染成 GitHub 仓库卡片，显示头像、描述、Star、Fork 与主要语言。",
  author: "EdgePress",
  minVersion: "1.0.0",
  permissions: ["net:*", "cache"],
  filters: {
    "post.content": function (ctx, html) {
      if (html.indexOf("github:") < 0 && html.indexOf("gh:") < 0) return html;
      var pattern = /\[\[(?:github|gh):\s*([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\s*\]\]/g;
      return html.replace(pattern, function (match, owner, repo) {
        return buildCard(ctx, owner, repo);
      });
    }
  }
});

var LANGUAGE_COLORS = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Go: "#00ADD8",
  Rust: "#dea584",
  Java: "#b07219",
  "C++": "#f34b7d",
  C: "#555555",
  "C#": "#178600",
  Ruby: "#701516",
  PHP: "#4F5D95",
  Swift: "#F05138",
  Kotlin: "#A97BFF",
  Dart: "#00B4AB",
  Shell: "#89e051",
  HTML: "#e34c26",
  CSS: "#563d7c",
  Vue: "#41b883",
  Lua: "#000080",
  Zig: "#ec915c"
};

function escapeHtml(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatCount(value) {
  var number = Number(value) || 0;
  if (number < 1000) return String(number);
  if (number >= 100000) return Math.round(number / 1000) + "k";
  return Math.round(number / 100) / 10 + "k";
}

function cacheTtl(ctx) {
  var ttl = Number(ctx.config && ctx.config.cacheTtl);
  if (!isFinite(ttl) || ttl < 60) return 1800;
  return Math.min(Math.round(ttl), 86400);
}

function loadRepo(ctx, owner, repo) {
  var key = "gh:" + owner.toLowerCase() + "/" + repo.toLowerCase();
  var cached = ctx.cache.get(key);
  if (cached) return cached;

  var headers = {
    accept: "application/vnd.github+json",
    "user-agent": "edgepress-github-card"
  };
  var token = ctx.config && ctx.config.token;
  if (token) headers.authorization = "Bearer " + String(token);

  var res = ctx.fetch(
    "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo),
    { headers: headers }
  );

  var data;
  if (res && res.ok && res.json && typeof res.json === "object") {
    var json = res.json;
    data = {
      // The displayed name is always built from the marker (owner/repo), so a
      // weird repository name can never inject markup into the heading.
      description: json.description ? String(json.description) : "",
      stars: Number(json.stargazers_count) || 0,
      forks: Number(json.forks_count) || 0,
      language: json.language ? String(json.language) : "",
      avatar: json.owner && json.owner.avatar_url ? String(json.owner.avatar_url) : "",
      url: json.html_url ? String(json.html_url) : ""
    };
  } else {
    ctx.warn("GitHub API " + (res ? res.status : "请求失败") + "：" + owner + "/" + repo);
    data = { error: true, status: res ? res.status : 0 };
  }

  ctx.cache.set(key, data, cacheTtl(ctx));
  return data;
}

function metaItem(icon, text) {
  return (
    '<span style="display:inline-flex;align-items:center;gap:.28rem">' +
    '<span aria-hidden="true" style="opacity:.6">' + icon + "</span>" +
    "<span>" + text + "</span>" +
    "</span>"
  );
}

function buildCard(ctx, owner, repo) {
  var data = loadRepo(ctx, owner, repo);
  var name = owner + "/" + repo;
  var href = (data && data.url) || "https://github.com/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  var avatar = (data && data.avatar) || "https://github.com/" + encodeURIComponent(owner) + ".png?size=80";

  var parts = [
    '<a class="ep-github-card" href="' + escapeHtml(href) + '" target="_blank" rel="noopener noreferrer"',
    ' style="display:flex;gap:.8rem;align-items:flex-start;padding:.9rem 1rem;margin:1rem 0;',
    "border:1px solid rgba(127,127,127,.28);border-radius:.8rem;text-decoration:none;color:inherit;",
    'background:rgba(127,127,127,.06)">',
    '<img src="' + escapeHtml(avatar) + '" alt="" width="44" height="44" loading="lazy"',
    ' style="width:44px;height:44px;border-radius:50%;flex:0 0 auto;object-fit:cover">',
    '<span style="display:flex;flex-direction:column;gap:.3rem;min-width:0;line-height:1.45">',
    '<span style="font-weight:600">' + escapeHtml(name) + "</span>"
  ];

  if (data && data.description) {
    parts.push(
      '<span style="font-size:.85rem;opacity:.78">' + escapeHtml(data.description) + "</span>"
    );
  }

  var meta = [];
  if (data && !data.error) {
    meta.push(metaItem("★", formatCount(data.stars)));
    meta.push(metaItem("⑂", formatCount(data.forks)));
    if (data.language) {
      var color = LANGUAGE_COLORS[data.language] || "#8b949e";
      meta.push(
        '<span style="display:inline-flex;align-items:center;gap:.28rem">' +
          '<span style="display:inline-block;width:.55rem;height:.55rem;border-radius:50%;background:' +
          color +
          '"></span>' +
          "<span>" +
          escapeHtml(data.language) +
          "</span>" +
          "</span>"
      );
    }
  } else {
    meta.push(metaItem("!", "暂时无法获取仓库信息"));
  }

  parts.push(
    '<span style="display:flex;flex-wrap:wrap;gap:.9rem;font-size:.78rem;opacity:.7">' +
      meta.join("") +
      "</span>",
    "</span></a>"
  );

  return parts.join("");
}
