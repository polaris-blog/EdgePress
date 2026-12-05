import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import type { AppBindings } from "./types";
import { canManageAllContent, loadUser, SESSION_COOKIE } from "./middleware/auth";
import { getUserBySession } from "./repositories/users";
import { getPostAdmin } from "./repositories/posts";
import { csrfGuard, noStore, securityHeaders } from "./middleware/security";
import { isInitialized } from "./services/setup";
import setupRoutes from "./routes/setup";
import authRoutes from "./routes/auth";
import publicRoutes, { serveMedia } from "./routes/public";
import adminRoutes from "./routes/admin/index";
import frontendRoutes from "./routes/frontend";
import { renderContentPreview, renderNotFound, serveAdminApp } from "./services/frontend";

const app = new Hono<AppBindings>();

app.use("*", securityHeaders());
app.use("/api/*", noStore());
app.use("/api/*", loadUser());
app.use("/api/admin/*", csrfGuard());
app.use("/api/auth/logout", csrfGuard());

// First-run gating: send visitors to the browser setup wizard until installed.
app.use("*", async (c, next) => {
  const path = c.req.path;
  const isSetupApi = path.startsWith("/api/setup");
  const isAuthApi = path.startsWith("/api/auth");
  const isAdminApp = path === "/admin" || path.startsWith("/admin/");
  const isPublicApi = path.startsWith("/api/public");
  const isAsset =
    path.startsWith("/static/") ||
    path === "/favicon.svg" ||
    path.startsWith("/admin/assets/") ||
    path.startsWith("/media/");
  // Static assets never need a database round-trip.
  if (isAsset) return next();
  try {
    if (await isInitialized(c.env)) return next();
  } catch {
    // Database not reachable yet: still allow the wizard to render diagnostics.
  }
  if (isSetupApi || isAuthApi || isAdminApp || isPublicApi) return next();
  if (c.req.method !== "GET") return next();
  return c.redirect("/admin/setup", 302);
});

app.route("/api/setup", setupRoutes);
app.route("/api/auth", authRoutes);
app.route("/api/public", publicRoutes);
app.route("/api/admin", adminRoutes);

app.all("/api/*", (c) => c.json({ ok: false, error: "接口不存在。" }, 404));

app.get("/admin/preview/:id", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  const user = token ? await getUserBySession(c.env, token).catch(() => null) : null;
  if (!user) return c.redirect("/admin/login", 302);
  const id = Number(c.req.param("id"));
  if (!Number.isFinite(id) || id <= 0) return renderNotFound(c);
  // Drafts, scheduled posts and pages of other authors must not be previewable
  // by lower-privileged accounts, otherwise the numeric id becomes a bypass.
  const post = await getPostAdmin(c.env, id).catch(() => null);
  if (!post) return renderNotFound(c);
  if (!canManageAllContent(user) && post.author_id !== user.id) {
    return c.text("权限不足", 403);
  }
  return renderContentPreview(c, id, post);
});

app.get("/admin", (c) => c.redirect("/admin/", 302));
app.get("/admin/*", async (c) => {
  if (c.req.path.replace(/\/$/, "") === "/admin/setup") {
    if (await isInitialized(c.env)) return c.redirect("/admin/", 302);
  }
  return serveAdminApp(c);
});

app.get("/media/*", (c) => serveMedia(c));

app.route("/", frontendRoutes);

app.notFound((c) => renderNotFound(c));

app.onError((error, c) => {
  console.error("Unhandled EdgePress error", error);
  if (c.req.path.startsWith("/api/")) {
    return c.json({ ok: false, error: "服务器内部错误。" }, 500);
  }
  return c.text("服务器内部错误", 500);
});

export default app;
