import { Hono } from "hono";
import { z } from "zod";
import { getCookie } from "hono/cookie";
import type { AppBindings } from "../types";
import { fail, ok, errorMessage, readJson } from "../lib/http";
import { authenticate, createSession, deleteSession, cleanupSessions } from "../repositories/users";
import { clearSessionCookies, ensureCsrfCookie, issueSessionCookies, SESSION_COOKIE } from "../middleware/auth";
import { hitRateLimit, resetRateLimit, addAuditLog } from "../repositories/stats";
import { isInitialized } from "../services/setup";
import { EDGEPRESS_VERSION } from "../services/setup";

const auth = new Hono<AppBindings>();

const loginSchema = z.object({
  identifier: z.string().min(1, "请输入用户名或邮箱").max(160),
  password: z.string().min(1, "请输入密码").max(200),
});

auth.post("/login", async (c) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  if (!(await hitRateLimit(c.env, `login:ip:${ip}`, 12, 600))) {
    return fail(c, "登录尝试过于频繁，请 10 分钟后再试。", 429);
  }
  const body = await readJson(c, loginSchema);
  if (!body.ok) return body.response;
  if (!(await hitRateLimit(c.env, `login:id:${body.data.identifier.toLowerCase()}`, 8, 600))) {
    return fail(c, "该账户尝试次数过多，请稍后再试。", 429);
  }
  try {
    const user = await authenticate(c.env, body.data.identifier, body.data.password);
    if (!user) {
      await addAuditLog(c.env, {
        action: "auth.login_failed",
        targetType: "user",
        targetId: body.data.identifier,
        ip,
      });
      return fail(c, "用户名或密码错误。", 401);
    }
    const session = await createSession(c.env, user, {
      ip,
      userAgent: c.req.header("user-agent") ?? "",
    });
    const csrfToken = issueSessionCookies(c, session.token);
    // The credential was correct, so the per-account counter must not keep
    // counting this attempt; otherwise legitimate re-logins get throttled.
    await resetRateLimit(c.env, `login:id:${body.data.identifier.toLowerCase()}`);
    await addAuditLog(c.env, { userId: user.id, action: "auth.login", targetType: "user", targetId: user.id, ip });
    try {
      c.executionCtx.waitUntil(cleanupSessions(c.env).catch(() => undefined));
    } catch {
      // ignore
    }
    return ok(c, {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        display_name: user.display_name,
        role: user.role,
        avatar_url: user.avatar_url,
      },
      csrfToken,
    });
  } catch (error) {
    return fail(c, errorMessage(error), 500);
  }
});

auth.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await deleteSession(c.env, token).catch(() => undefined);
  }
  const user = c.get("user");
  if (user) {
    await addAuditLog(c.env, { userId: user.id, action: "auth.logout", targetType: "user", targetId: user.id });
  }
  clearSessionCookies(c);
  return ok(c, { loggedOut: true });
});

auth.get("/me", async (c) => {
  const initialized = await isInitialized(c.env);
  const user = c.get("user");
  const csrfToken = user ? ensureCsrfCookie(c) : null;
  return ok(c, {
    initialized,
    user,
    csrfToken,
    version: EDGEPRESS_VERSION,
    capabilities: {
      kv: Boolean(c.env.CACHE),
      r2: Boolean(c.env.STORAGE),
    },
  });
});

export default auth;
