import type { Env } from "../types";
import { listEnabledPlugins, logPlugin } from "../repositories/plugins";
import { callPluginFilter, callPluginHook, QUICKJS_LIMITS, type QuickJSLog } from "./quickjs";

async function persistLogs(env: Env, pluginId: string, logs: QuickJSLog[]): Promise<void> {
  for (const entry of logs) {
    await logPlugin(env, pluginId, entry.level, `[${pluginId}] ${entry.message}`);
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
    try {
      const result = await callPluginHook(plugin, hook, payload);
      await persistLogs(env, plugin.id, result.logs);
      if (result.error) {
        await logPlugin(env, plugin.id, "error", `Hook ${hook} 失败：${result.error}`);
      }
    } catch (error) {
      await logPlugin(
        env,
        plugin.id,
        "error",
        `Hook ${hook} 失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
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
    try {
      const filtered = await callPluginFilter(plugin, filter, result, payload);
      await persistLogs(env, plugin.id, filtered.logs);
      if (filtered.error) {
        await logPlugin(env, plugin.id, "error", `Filter ${filter} 失败：${filtered.error}`);
      } else {
        result = filtered.value;
      }
    } catch (error) {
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
    interruptBudget: QUICKJS_LIMITS.interruptBudget,
    memoryLimitBytes: QUICKJS_LIMITS.memoryBytes,
    networkAccess: false,
    databaseAccess: false,
    note: "插件源码在 QuickJS Wasm 沙箱中执行；不开放网络、D1、KV、R2 或 Secrets。",
  };
}
