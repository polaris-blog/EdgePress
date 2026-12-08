import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { AppBindings } from "../types";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Built once: the policy is static, so every HTML response reuses one string. */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "img-src 'self' data: https:",
  "media-src 'self' https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  "script-src-attr 'none'",
  "object-src 'none'",
  "font-src 'self' data:",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.bilibili.com https://player.vimeo.com",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

export function securityHeaders(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    await next();
    const headers = c.res.headers;
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
    headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
    if (c.req.path.startsWith("/admin") || c.req.path.startsWith("/api/admin")) {
      headers.set("x-frame-options", "DENY");
    } else {
      headers.set("x-frame-options", "SAMEORIGIN");
    }
    const contentType = headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      headers.set("content-security-policy", CONTENT_SECURITY_POLICY);
      headers.set("cross-origin-opener-policy", "same-origin");
      headers.set("cross-origin-resource-policy", "same-origin");
    }
    // Every request runs this middleware: a prefix check beats parsing the URL.
    if (c.req.url.startsWith("https://")) {
      headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
    }
  };
}

/** Same-origin + double-submit CSRF protection for admin mutations. */
export function csrfGuard(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    if (!MUTATION_METHODS.has(c.req.method)) return next();
    const requestUrl = new URL(c.req.url);
    const origin = c.req.header("origin");
    const referer = c.req.header("referer");
    const source = origin ?? referer;
    if (source) {
      try {
        if (new URL(source).host !== requestUrl.host) {
          return c.json({ ok: false, error: "跨站请求被拒绝（Origin 校验失败）。" }, 403);
        }
      } catch {
        return c.json({ ok: false, error: "非法来源。" }, 403);
      }
    }
    const fetchSite = c.req.header("sec-fetch-site");
    if (fetchSite && !["same-origin", "same-site", "none"].includes(fetchSite)) {
      return c.json({ ok: false, error: "跨站请求被拒绝（Sec-Fetch-Site）。" }, 403);
    }
    const cookieToken = getCookie(c, "ep_csrf");
    const headerToken = c.req.header("x-csrf-token");
    if (!cookieToken || !headerToken || cookieToken !== headerToken) {
      return c.json({ ok: false, error: "CSRF 校验失败，请刷新后台页面后重试。" }, 403);
    }
    return next();
  };
}

export function noStore(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    await next();
    if (c.req.path.startsWith("/api/") || c.req.path.startsWith("/admin")) {
      c.res.headers.set("cache-control", "no-store");
    }
  };
}
