import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../types";
import { fail, ok, errorMessage, readJson } from "../lib/http";
import { clearInitCache, getSetupStatus, installSite, isInitialized } from "../services/setup";
import { hitRateLimit } from "../repositories/stats";
import { ensureSchema } from "../services/migrations";

const setup = new Hono<AppBindings>();

setup.get("/status", async (c) => {
  const initialized = await isInitialized(c.env);
  if (initialized) return ok(c, { initialized: true });
  const status = await getSetupStatus(c.env, new URL(c.req.url).origin);
  return ok(c, status);
});

setup.post("/migrate", async (c) => {
  if (await isInitialized(c.env)) return fail(c, "站点已初始化，迁移入口已锁定。", 403);
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  if (!(await hitRateLimit(c.env, `setup-migrate:${ip}`, 10, 600))) {
    return fail(c, "迁移请求过于频繁，请稍后再试。", 429);
  }
  try {
    await ensureSchema(c.env);
    return ok(c, { applied: true });
  } catch (error) {
    return fail(c, `数据库迁移失败：${errorMessage(error)}`, 500);
  }
});

const installSchema = z.object({
  adminUsername: z
    .string()
    .min(3, "用户名至少 3 个字符")
    .max(32, "用户名最多 32 个字符")
    .regex(/^[a-zA-Z0-9_-]+$/, "用户名只能包含字母、数字、- 和 _"),
  adminEmail: z.string().email("请输入有效的邮箱地址"),
  adminPassword: z.string().min(8, "密码至少 8 个字符").max(128),
  siteTitle: z.string().min(1, "请填写站点名称").max(80),
  siteDescription: z.string().max(300).optional().default(""),
  siteUrl: z.string().url("站点 URL 必须是完整地址").optional(),
  themeId: z.string().max(40).optional().default("default"),
  language: z.string().max(20).optional().default("zh-CN"),
  timezone: z.string().max(60).optional().default("Asia/Shanghai"),
  seedContent: z.boolean().optional().default(true),
});

setup.post("/install", async (c) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  if (!(await hitRateLimit(c.env, `setup:${ip}`, 5, 600))) {
    return fail(c, "初始化尝试过于频繁，请稍后再试。", 429);
  }
  if (await isInitialized(c.env)) {
    return fail(c, "站点已经初始化，初始化入口已锁定。", 403);
  }
  const body = await readJson(c, installSchema);
  if (!body.ok) return body.response;
  const origin = new URL(c.req.url).origin;
  try {
    const result = await installSite(c.env, {
      adminUsername: body.data.adminUsername,
      adminEmail: body.data.adminEmail,
      adminPassword: body.data.adminPassword,
      siteTitle: body.data.siteTitle,
      siteDescription: body.data.siteDescription,
      siteUrl: body.data.siteUrl || origin,
      themeId: body.data.themeId,
      language: body.data.language,
      timezone: body.data.timezone,
      seedContent: body.data.seedContent,
    });
    clearInitCache();
    return ok(c, { userId: result.userId }, 201);
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

export default setup;
