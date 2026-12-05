import type { Env } from "../types";
import { listEnabledPlugins, logPlugin, logPluginBatch } from "../repositories/plugins";
import {
  callPluginContentHook,
  callPluginFilter,
  callPluginHook,
  QUICKJS_LIMITS,
  type QuickJSHostContext,
  type QuickJSLog,
} from "./quickjs";
import { applyCommentPatch, applyPostPatch, type CommentPatchFields, type PostPatchFields } from "./patch";
import { createNetworkGateway, hasNetworkPermission, NETWORK_LIMITS } from "./network";
import {
  bindPluginDataRepos,
  createPluginDataContext,
  DATA_PERMISSIONS,
  hasPermission,
  sourceUsesSettings,
} from "./data";

function pluginHostContext(
  env: Env,
  pluginId: string,
  permissions: string[],
  audit: QuickJSLog[],
  pluginSource: string,
): QuickJSHostContext | undefined {
  const needsNetwork = hasNetworkPermission(permissions);
  const needsData =
    DATA_PERMISSIONS.some((permission) => hasPermission(permissions, permission)) ||
    sourceUsesSettings(pluginSource);
  if (!needsNetwork && !needsData) return undefined;
  return {
    network: needsNetwork
      ? {
          gateway: createNetworkGateway({
            pluginId,
            logger: (level, message) => audit.push({ level, message }),
          }),
        }
      : undefined,
    data: needsData
      ? createPluginDataContext({ pluginId, permissions, repos: bindPluginDataRepos(env, pluginId) })
      : undefined,
  };
}

async function persistLogs(env: Env, pluginId: string, logs: QuickJSLog[]): Promise<void> {
  if (!logs.length) return;
  try {
    await logPluginBatch(
      env,
      pluginId,
      logs.map((entry) => ({ level: entry.level, message: `[${pluginId}] ${entry.message}` })),
    );
  } catch {
    // Logging must never break the request.
  }
}

async function pluginsForHook(env: Env, hook: string) {
  try {
    const plugins = await listEnabledPlugins(env);
    return plugins.filter((plugin) => plugin.manifest.hooks?.includes(hook));
  } catch {
    return [];
  }
}

async function pluginsForFilter(env: Env, filter: string) {
  try {
    const plugins = await listEnabledPlugins(env);
    return plugins.filter((plugin) => plugin.manifest.filters?.includes(filter));
  } catch {
    return [];
  }
}

/** Runs enabled QuickJS hooks sequentially with per-plugin error isolation. */
export async function runHook(env: Env, hook: string, payload: Record<string, unknown>): Promise<void> {
  const plugins = await pluginsForHook(env, hook);
  // No plugin registered this hook: never pay for a QuickJS runtime.
  if (!plugins.length) return;
  for (const plugin of plugins) {
    const audit: QuickJSLog[] = [];
    try {
      const host = pluginHostContext(env, plugin.id, plugin.manifest.permissions, audit, plugin.source);
      const result = await callPluginHook(plugin, hook, payload, host);
      await persistLogs(env, plugin.id, [...audit, ...result.logs]);
      if (result.error) {
        await logPlugin(env, plugin.id, "error", `Hook ${hook} 失败：${result.error}`);
      }
    } catch (error) {
      await persistLogs(env, plugin.id, audit);
      await logPlugin(
        env,
        plugin.id,
        "error",
        `Hook ${hook} 失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export interface ContentHookOutcome {
  /** Set when a plugin called `ctx.reject(...)`; the caller must not save. */
  rejected: string | null;
  post: PostPatchFields;
  comment: CommentPatchFields;
}

function mergeImage(payload: Record<string, unknown>, key: "post" | "comment"): Record<string, unknown> {
  const source = payload[key];
  return { ...payload, [key]: source && typeof source === "object" ? { ...(source as Record<string, unknown>) } : {} };
}

/**
 * Runs `post.before*` / `comment.beforeCreate` plugins in order. Each plugin
 * sees the previous plugin's edits; a rejection stops the chain immediately.
 */
export async function runContentHook(
  env: Env,
  hook: string,
  payload: Record<string, unknown>,
  kind: "post" | "comment",
): Promise<ContentHookOutcome> {
  const outcome: ContentHookOutcome = { rejected: null, post: {}, comment: {} };
  const plugins = await pluginsForHook(env, hook);
  if (!plugins.length) return outcome;

  let working = mergeImage(payload, kind);
  for (const plugin of plugins) {
    const audit: QuickJSLog[] = [];
    try {
      const host = pluginHostContext(env, plugin.id, plugin.manifest.permissions, audit, plugin.source);
      const result = await callPluginContentHook(plugin, hook, working, host);
      await persistLogs(env, plugin.id, [...audit, ...result.logs]);
      if (result.error) {
        await logPlugin(env, plugin.id, "error", `Hook ${hook} 失败：${result.error}`);
        continue;
      }
      if (result.rejected) {
        outcome.rejected = result.rejected;
        break;
      }
      if (!result.value || typeof result.value !== "object" || Array.isArray(result.value)) continue;
      const applied = kind === "post" ? applyPostPatch(result.value) : applyCommentPatch(result.value);
      const fields = applied.fields as Record<string, unknown>;
      if (kind === "post") Object.assign(outcome.post, applied.fields);
      else Object.assign(outcome.comment, applied.fields);
      if (Object.keys(fields).length) {
        const container = working[kind] as Record<string, unknown>;
        Object.assign(container, fields);
      }
    } catch (error) {
      await persistLogs(env, plugin.id, audit);
      await logPlugin(
        env,
        plugin.id,
        "error",
        `Hook ${hook} 失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return outcome;
}

/** Applies enabled QuickJS filters sequentially in registration order. */
export async function runFilter(
  env: Env,
  filter: string,
  value: string,
  payload: Record<string, unknown> = {},
): Promise<string> {
  const plugins = await pluginsForFilter(env, filter);
  if (!plugins.length) return value;
  let result = value;
  for (const plugin of plugins) {
    const audit: QuickJSLog[] = [];
    try {
      const host = pluginHostContext(env, plugin.id, plugin.manifest.permissions, audit, plugin.source);
      const filtered = await callPluginFilter(plugin, filter, result, payload, host);
      await persistLogs(env, plugin.id, [...audit, ...filtered.logs]);
      if (filtered.error) {
        await logPlugin(env, plugin.id, "error", `Filter ${filter} 失败：${filtered.error}`);
      } else {
        result = filtered.value;
      }
    } catch (error) {
      await persistLogs(env, plugin.id, audit);
      await logPlugin(
        env,
        plugin.id,
        "error",
        `Filter ${filter} 失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return result;
}

/** Runtime metadata used by the admin/status screens. */
export function pluginCapabilities() {
  return {
    engine: "quickjs",
    engines: {
      sync: "未声明 net/store/cache/content.read 的插件（快速路径）",
      asyncify: "声明了联网或数据权限的插件（可用 ctx.fetch / ctx.store / ctx.cache / ctx.content）",
    },
    interruptBudget: QUICKJS_LIMITS.interruptBudget,
    memoryLimitBytes: QUICKJS_LIMITS.memoryBytes,
    executionTimeoutMs: QUICKJS_LIMITS.executionTimeoutMs,
    networkAccess: true,
    network: {
      mode: "open" as const,
      maxRequests: NETWORK_LIMITS.maxRequests,
      timeoutMs: NETWORK_LIMITS.timeoutMs,
      maxResponseBytes: NETWORK_LIMITS.maxResponseBytes,
      maxRedirects: NETWORK_LIMITS.maxRedirects,
    },
    databaseAccess: false,
    note:
      "插件源码在 QuickJS Wasm 沙箱中执行；不开放 D1、KV、R2 或 Secrets。ctx.fetch 需 net: 权限（可访问任意 http/https）；ctx.store / ctx.cache / ctx.content 需 store / cache / content.read 权限。声明这些权限后自动切换到 asyncify 引擎，方法调用在插件内是同步的。",
  };
}
