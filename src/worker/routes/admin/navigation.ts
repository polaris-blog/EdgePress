import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../../types";
import { fail, ok, readJson } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import { getSettings, saveSettings } from "../../repositories/settings";
import { addAuditLog } from "../../repositories/stats";
import { clearMemoryCache } from "../../services/cache";
import { MENU_ITEM_LIMIT, sanitizeMenu } from "../../lib/menu";

const navigation = new Hono<AppBindings>();

const menuSchema = z.object({
  items: z.array(z.unknown()).max(MENU_ITEM_LIMIT + 8),
});

navigation.get("/", async (c) => {
  const settings = await getSettings(c.env);
  return ok(c, { items: sanitizeMenu(settings.menu_json) });
});

navigation.put("/", async (c) => {
  const user = currentUser(c);
  if (!canManageSite(user)) return fail(c, "权限不足。", 403);
  const body = await readJson(c, menuSchema);
  if (!body.ok) return body.response;

  const items = sanitizeMenu(body.data.items);
  if (items.length !== body.data.items.length) {
    // A silently dropped entry would confuse the editor, so reject instead.
    return fail(
      c,
      `最多 ${MENU_ITEM_LIMIT} 项，且每项都需要标题与合法链接（/archive、https://… 或 mailto:）。`,
      422,
    );
  }
  if (!items.length) return fail(c, "至少保留一个导航菜单项。", 422);

  const current = await getSettings(c.env, false);
  // Content version bump in the same write: the header is part of every page.
  await saveSettings(c.env, {
    menu_json: items,
    content_version: String(Number(current.content_version || 0) + 1),
  });
  clearMemoryCache();
  await addAuditLog(c.env, {
    userId: user.id,
    action: "navigation.updated",
    targetType: "site",
    targetId: "menu",
    detail: `更新导航菜单（${items.length} 项）`,
  });
  return ok(c, { items });
});

export default navigation;
