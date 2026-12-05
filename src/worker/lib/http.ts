import type { Context } from "hono";
import type { AppBindings } from "../types";
import type { ZodType } from "zod";

export function ok<T>(c: Context<AppBindings>, data: T, status = 200): Response {
  return c.json({ ok: true as const, data }, status as never);
}

export function fail(c: Context<AppBindings>, error: string, status = 400, details?: unknown): Response {
  return c.json({ ok: false as const, error, details }, status as never);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function readJson<T>(
  c: Context<AppBindings>,
  schema: ZodType<T>,
): Promise<{ ok: true; data: T } | { ok: false; response: Response }> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    return { ok: false, response: fail(c, "请求体必须是合法的 JSON。", 400) };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    return {
      ok: false,
      response: fail(c, issues[0]?.message ?? "输入校验失败。", 422, issues),
    };
  }
  return { ok: true, data: parsed.data };
}

export function intParam(value: string | undefined, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}
