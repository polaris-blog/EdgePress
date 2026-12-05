import type { MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { AppBindings, Role, SessionUser } from "../types";
import { getUserBySession } from "../repositories/users";
import { randomToken } from "../lib/crypto";

export const SESSION_COOKIE = "ep_session";
export const CSRF_COOKIE = "ep_csrf";

function isSecureRequest(url: string): boolean {
  const parsed = new URL(url);
  return parsed.protocol === "https:" && parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1";
}

/**
 * Issues the session cookie plus a fresh double-submit CSRF token. The token is
 * returned so callers can echo it without re-reading the request cookies (the
 * Set-Cookie headers are not visible to getCookie()).
 */
export function issueSessionCookies(c: Parameters<MiddlewareHandler<AppBindings>>[0], token: string): string {
  const csrfToken = randomToken(16);
  const secure = isSecureRequest(c.req.url);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  setCookie(c, CSRF_COOKIE, csrfToken, {
    httpOnly: false,
    secure,
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return csrfToken;
}

export function clearSessionCookies(c: Parameters<MiddlewareHandler<AppBindings>>[0]): void {
  setCookie(c, SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0, sameSite: "Lax" });
  setCookie(c, CSRF_COOKIE, "", { httpOnly: false, path: "/", maxAge: 0, sameSite: "Lax" });
}

export function ensureCsrfCookie(c: Parameters<MiddlewareHandler<AppBindings>>[0]): string {
  const existing = getCookie(c, CSRF_COOKIE);
  if (existing) return existing;
  const token = randomToken(16);
  setCookie(c, CSRF_COOKIE, token, {
    httpOnly: false,
    secure: isSecureRequest(c.req.url),
    sameSite: "Lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60,
  });
  return token;
}

export function loadUser(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      try {
        const user = await getUserBySession(c.env, token);
        c.set("user", user);
      } catch {
        c.set("user", null);
      }
    } else {
      c.set("user", null);
    }
    c.set("requestId", crypto.randomUUID());
    await next();
  };
}

export function requireAuth(): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    if (!c.get("user")) {
      return c.json({ ok: false, error: "未登录或会话已过期。" }, 401);
    }
    await next();
  };
}

export function requireRole(roles: Role[]): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const user = c.get("user");
    if (!user) return c.json({ ok: false, error: "未登录或会话已过期。" }, 401);
    if (!roles.includes(user.role)) {
      return c.json({ ok: false, error: "权限不足。" }, 403);
    }
    await next();
  };
}

export function currentUser(c: { get: (key: "user") => SessionUser | null }): SessionUser {
  const user = c.get("user");
  if (!user) throw new Error("Unauthenticated");
  return user;
}

export function canEditOwnContent(user: SessionUser): boolean {
  return ["super_admin", "administrator", "editor", "author", "contributor"].includes(user.role);
}

export function canPublishContent(user: SessionUser): boolean {
  return ["super_admin", "administrator", "editor", "author"].includes(user.role);
}

export function canManageAllContent(user: SessionUser): boolean {
  return ["super_admin", "administrator", "editor"].includes(user.role);
}

export function canManageSite(user: SessionUser): boolean {
  return ["super_admin", "administrator"].includes(user.role);
}
