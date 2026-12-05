import { Hono } from "hono";
import type { AppBindings } from "../types";
import { isProbePath } from "../lib/text";
import { getSettings } from "../repositories/settings";
import {
  renderHome,
  renderPostPage,
  renderStandalonePage,
  renderArchivePage,
  renderCategoryPage,
  renderTagPage,
  renderSearchPage,
  renderCategoriesIndex,
  renderTagsIndex,
  renderNotFound,
  renderThemeCss,
  renderRss,
  renderSitemap,
  renderRobots,
} from "../services/frontend";

const frontend = new Hono<AppBindings>();

/** Clamp pagination so absurd values cannot create unbounded cache entries. */
function pageNumber(value: string | undefined): number {
  const page = Number(value);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(10_000, Math.trunc(page));
}

frontend.get("/", (c) => {
  // Old/incorrect links such as /?page=3 keep working, but canonicalise them.
  const requested = pageNumber(c.req.query("page"));
  if (requested > 1) return c.redirect(`/page/${requested}`, 301);
  return renderHome(c, 1);
});
frontend.get("/page/:page", (c) => {
  const page = pageNumber(c.req.param("page"));
  // /page/1 duplicates the homepage; keep one canonical URL.
  if (page === 1) return c.redirect("/", 301);
  return renderHome(c, page);
});
frontend.get("/post/:slug", (c) => renderPostPage(c, c.req.param("slug")));
frontend.get("/archive", (c) => renderArchivePage(c));
frontend.get("/categories", (c) => renderCategoriesIndex(c));
frontend.get("/tags", (c) => renderTagsIndex(c));
frontend.get("/category/:slug", (c) => renderCategoryPage(c, c.req.param("slug")));
frontend.get("/tag/:slug", (c) => renderTagPage(c, c.req.param("slug")));
frontend.get("/search", (c) => renderSearchPage(c));
frontend.get("/rss.xml", (c) => renderRss(c));
frontend.get("/sitemap.xml", (c) => renderSitemap(c));
frontend.get("/robots.txt", (c) => renderRobots(c));
frontend.get("/theme.css", (c) => renderThemeCss(c));

// Browsers and iOS probe these even when the site only ships favicon.svg.
// Answering without hitting the database avoids a render + D1 query per visitor.
for (const path of ["/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"]) {
  frontend.get(path, (c) => c.redirect("/favicon.svg", 302));
}

// Custom permalink support: the configured pattern must be /<prefix>/{slug}.
frontend.get("/:section/:slug", async (c) => {
  const section = c.req.param("section");
  const slug = c.req.param("slug");
  // Scanner traffic (/wp-login.php, /.env/...) never matches a slug, so answer
  // before touching D1.
  if (isProbePath(section) || isProbePath(slug)) return renderNotFound(c);
  const settings = await getSettings(c.env);
  const expected = (settings.permalink_pattern || "/post/{slug}").replace("{slug}", slug);
  const pair = `/${section}/${slug}`;
  if (pair === expected) {
    return renderPostPage(c, slug);
  }
  return renderNotFound(c);
});

frontend.get("/:slug", (c) => {
  const slug = c.req.param("slug");
  if (isProbePath(slug)) return renderNotFound(c);
  return renderStandalonePage(c, slug);
});

export default frontend;
