import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../../types";
import { fail, ok, errorMessage, readJson } from "../../lib/http";
import { canManageSite, currentUser } from "../../middleware/auth";
import {
  clearPluginLogs,
  createPlugin,
  getPluginById,
  getPluginStats,
  listPluginLogs,
  listPlugins,
  setPluginStatus,
  uninstallPlugin,
  updatePluginConfig,
  updatePluginSource,
} from "../../repositories/plugins";
import { pluginCapabilities, runHook } from "../../plugins/runtime";
import { resolveConfig, sanitizeFlatConfig } from "../../../shared/config";
import { inspectPluginSource } from "../../plugins/quickjs";
import { addAuditLog } from "../../repositories/stats";
import { getSettings, bumpContentVersion } from "../../repositories/settings";

const plugins = new Hono<AppBindings>();

plugins.use("*", async (c, next) => {
  const user = c.get("user");
  if (!user || !canManageSite(user)) return fail(c, "需要管理员权限。", 403);
  return next();
});

plugins.get("/", async (c) => {
  const [items, logs, stats, settings] = await Promise.all([
    listPlugins(c.env),
    listPluginLogs(c.env, undefined, 20),
    getPluginStats(c.env),
    getSettings(c.env),
  ]);
  return ok(c, {
    items,
    stats,
    logs,
    runtime: pluginCapabilities(),
    siteInitialized: settings.site_initialized,
  });
});

const sourceSchema = z.object({
  source: z.string().min(20).max(80_000),
});

plugins.post("/", async (c) => {
  const body = await readJson(c, sourceSchema);
  if (!body.ok) return body.response;
  try {
    const manifest = await inspectPluginSource(body.data.source);
    if (await getPluginById(c.env, manifest.id)) {
      return fail(c, `插件 ${manifest.id} 已存在。`, 409);
    }
    await createPlugin(c.env, manifest, body.data.source);
    await bumpContentVersion(c.env);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "plugin.installed",
      targetType: "plugin",
      targetId: manifest.id,
      detail: `${manifest.name} ${manifest.version} (QuickJS)`,
    });
    return ok(c, { id: manifest.id, manifest }, 201);
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

plugins.get("/logs/all", async (c) => {
  const pluginId = c.req.query("pluginId");
  return ok(c, await listPluginLogs(c.env, pluginId, 100));
});

plugins.delete("/logs/all", async (c) => {
  await clearPluginLogs(c.env);
  return ok(c, { cleared: true });
});

plugins.get("/:id", async (c) => {
  const plugin = await getPluginById(c.env, c.req.param("id"));
  if (!plugin) return fail(c, "插件不存在。", 404);
  return ok(c, plugin);
});

plugins.put("/:id/source", async (c) => {
  const id = c.req.param("id");
  const body = await readJson(c, sourceSchema);
  if (!body.ok) return body.response;
  try {
    const manifest = await inspectPluginSource(body.data.source);
    if (manifest.id !== id) {
      return fail(c, `源码中的插件 id 必须保持为 ${id}。`, 400);
    }
    await updatePluginSource(c.env, id, manifest, body.data.source);
    await bumpContentVersion(c.env);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "plugin.source_updated",
      targetType: "plugin",
      targetId: id,
      detail: `${manifest.name} ${manifest.version}`,
    });
    return ok(c, { id, manifest });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

const statusSchema = z.object({ status: z.enum(["enabled", "disabled"]) });

plugins.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJson(c, statusSchema);
  if (!body.ok) return body.response;
  try {
    await setPluginStatus(c.env, id, body.data.status);
    await bumpContentVersion(c.env);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: `plugin.${body.data.status}`,
      targetType: "plugin",
      targetId: id,
    });
    if (body.data.status === "enabled") {
      await runHook(c.env, "system.pluginEnabled", { plugin: { id } });
    }
    return ok(c, { status: body.data.status });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

const configSchema = z.object({ config: z.record(z.string(), z.unknown()) });

plugins.put("/:id/config", async (c) => {
  const body = await readJson(c, configSchema);
  if (!body.ok) return body.response;
  const id = c.req.param("id");
  try {
    const plugin = await getPluginById(c.env, id);
    if (!plugin) return fail(c, "插件不存在。", 404);
    // Same coercion as theme settings: values the schema does not declare are
    // dropped, so the stored config always matches what the admin form shows.
    const schema = plugin.manifest?.settings ?? {};
    const config = Object.keys(schema).length
      ? resolveConfig(schema, body.data.config)
      : sanitizeFlatConfig(body.data.config);
    await updatePluginConfig(c.env, id, config);
    await bumpContentVersion(c.env);
    return ok(c, { config });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

plugins.delete("/:id", async (c) => {
  try {
    await uninstallPlugin(c.env, c.req.param("id"));
    await bumpContentVersion(c.env);
    await addAuditLog(c.env, {
      userId: currentUser(c).id,
      action: "plugin.uninstalled",
      targetType: "plugin",
      targetId: c.req.param("id"),
    });
    return ok(c, { deleted: true });
  } catch (error) {
    return fail(c, errorMessage(error), 400);
  }
});

export default plugins;
