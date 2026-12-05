import {
  getQuickJSWASMModule,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSWASMModule,
} from "@cf-wasm/quickjs";
import type { PluginManifest } from "./types";

export const QUICKJS_LIMITS = {
  /** Interrupt-handler budget. Workers freeze Date.now() during CPU work. */
  interruptBudget: 2_000,
  memoryBytes: 8 * 1024 * 1024,
  stackBytes: 512 * 1024,
  maxSourceBytes: 80_000,
  maxLogs: 20,
  maxFilterBytes: 200_000,
} as const;

export const SUPPORTED_HOOKS = [
  "post.published",
  "post.afterUpdate",
  "post.afterDelete",
  "comment.created",
  "comment.approved",
  "comment.deleted",
  "comment.replied",
  "system.initialized",
  "system.cacheCleared",
  "system.pluginEnabled",
] as const;

export const SUPPORTED_FILTERS = ["head.afterRender", "footer.afterRender"] as const;

export type SupportedHook = (typeof SUPPORTED_HOOKS)[number];
export type SupportedFilter = (typeof SUPPORTED_FILTERS)[number];

export interface QuickJSLog {
  level: "info" | "warn" | "error";
  message: string;
}

export interface QuickJSPlugin {
  id: string;
  source: string;
  config: Record<string, unknown>;
  manifest: PluginManifest;
}

export interface QuickJSExecutionResult {
  logs: QuickJSLog[];
  error?: string;
}

export interface QuickJSFilterResult extends QuickJSExecutionResult {
  value: string;
}

class PluginRuntimeError extends Error {}

let modulePromise: Promise<QuickJSWASMModule> | null = null;

function loadEngine(): Promise<QuickJSWASMModule> {
  if (!modulePromise) modulePromise = getQuickJSWASMModule();
  return modulePromise;
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string"))];
}

function truncate(value: string, max = 1000): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function handleText(context: QuickJSContext, handle: QuickJSHandle): string {
  try {
    if (context.typeof(handle) === "string") return context.getString(handle);
    const dumped = context.dump(handle);
    if (typeof dumped === "string") return dumped;
    return JSON.stringify(dumped);
  } catch {
    return "（无法序列化的值）";
  }
}

function errorText(context: QuickJSContext, handle: QuickJSHandle): string {
  try {
    const dumped = context.dump(handle);
    if (dumped && typeof dumped === "object" && "message" in dumped) {
      const message = (dumped as { message?: unknown }).message;
      if (typeof message === "string" && message) return message;
    }
    return typeof dumped === "string" ? dumped : JSON.stringify(dumped);
  } catch {
    return "QuickJS 执行失败";
  }
}

function toHandle(context: QuickJSContext, value: unknown): QuickJSHandle {
  if (value === null) return context.null;
  if (value === undefined) return context.undefined;
  if (typeof value === "string") return context.newString(value);
  if (typeof value === "number") return context.newNumber(value);
  if (typeof value === "boolean") return value ? context.true : context.false;
  if (Array.isArray(value)) {
    const array = context.newArray();
    for (let index = 0; index < value.length; index += 1) {
      const child = toHandle(context, value[index]);
      context.setProp(array, index, child);
      child.dispose();
    }
    return array;
  }
  if (typeof value === "object") {
    const object = context.newObject();
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const handle = toHandle(context, child);
      context.setProp(object, key, handle);
      handle.dispose();
    }
    return object;
  }
  return context.undefined;
}

function pushLog(context: QuickJSContext, logs: QuickJSLog[], level: QuickJSLog["level"], value: QuickJSHandle): void {
  if (logs.length >= QUICKJS_LIMITS.maxLogs) return;
  logs.push({ level, message: truncate(handleText(context, value), 1000) });
}

function createHost(
  context: QuickJSContext,
  config: Record<string, unknown>,
  meta: { id: string; version: string },
  logs: QuickJSLog[],
): QuickJSHandle {
  const host = context.newObject();
  context.setProp(host, "id", context.newString(meta.id));
  context.setProp(host, "version", context.newString(meta.version));
  const configHandle = toHandle(context, config);
  context.setProp(host, "config", configHandle);
  configHandle.dispose();

  for (const [method, level] of [
    ["log", "info"],
    ["warn", "warn"],
    ["error", "error"],
  ] as const) {
    const fn = context.newFunction(method, (value) => {
      pushLog(context, logs, level, value);
      return context.undefined;
    });
    context.setProp(host, method, fn);
    fn.dispose();
  }

  const consoleObject = context.newObject();
  for (const [method, level] of [
    ["log", "info"],
    ["warn", "warn"],
    ["error", "error"],
  ] as const) {
    const fn = context.newFunction(method, (value) => {
      pushLog(context, logs, level, value);
      return context.undefined;
    });
    context.setProp(consoleObject, method, fn);
    fn.dispose();
  }
  context.setProp(context.global, "console", consoleObject);
  consoleObject.dispose();

  return host;
}

interface SandboxSession {
  context: QuickJSContext;
  host: QuickJSHandle;
  definition: QuickJSHandle;
}

/**
 * Creates a fresh QuickJS runtime for one execution. Plugin state must not be
 * reused across requests; the runtime is disposed in all paths.
 */
async function runSandbox<T>(
  source: string,
  config: Record<string, unknown>,
  meta: { id: string; version: string },
  task: (session: SandboxSession) => T | Promise<T>,
): Promise<{ value?: T; logs: QuickJSLog[]; error?: string }> {
  const logs: QuickJSLog[] = [];
  if (source.length > QUICKJS_LIMITS.maxSourceBytes) {
    return { logs, error: `插件源码超过 ${QUICKJS_LIMITS.maxSourceBytes} 字符限制` };
  }

  let runtime: QuickJSRuntime | undefined;
  let context: QuickJSContext | undefined;
  let host: QuickJSHandle | undefined;
  let definition: QuickJSHandle | undefined;
  let interrupted = false;

  try {
    const QuickJS = await loadEngine();
    runtime = QuickJS.newRuntime();
    runtime.setMemoryLimit(QUICKJS_LIMITS.memoryBytes);
    runtime.setMaxStackSize(QUICKJS_LIMITS.stackBytes);
    let ticks = 0;
    runtime.setInterruptHandler(() => {
      ticks += 1;
      if (ticks > QUICKJS_LIMITS.interruptBudget) {
        interrupted = true;
        return true;
      }
      return false;
    });

    context = runtime.newContext();
    host = createHost(context, config, meta, logs);

    let captured: QuickJSHandle | undefined;
    const register = context.newFunction("plugin", (value) => {
      captured?.dispose();
      captured = value.dup();
      return context?.undefined;
    });
    context.setProp(context.global, "plugin", register);
    register.dispose();

    const evaluated = context.evalCode(source, "plugin.js");
    if (evaluated.error) {
      const message = errorText(context, evaluated.error);
      evaluated.error.dispose();
      throw new PluginRuntimeError(message);
    }
    evaluated.value.dispose();
    if (!captured) throw new PluginRuntimeError("插件必须调用 plugin({...}) 进行注册");
    definition = captured;

    const value = await task({ context, host, definition });
    return { value, logs };
  } catch (error) {
    const message = interrupted
      ? "插件执行超出指令预算，可能存在死循环或过重的计算"
      : error instanceof Error
        ? error.message
        : String(error);
    return { logs, error: truncate(message, 2000) };
  } finally {
    // An interrupted QuickJS runtime can fail its own GC assertion while
    // shutting down. Never let cleanup replace the original execution result.
    safeDispose(definition);
    safeDispose(host);
    safeDispose(context);
    safeDispose(runtime);
  }
}

function safeDispose(value: { dispose(): void } | undefined): void {
  try {
    value?.dispose();
  } catch {
    // The isolate will reclaim the failed Wasm heap when the request ends.
  }
}

function getHandler(
  context: QuickJSContext,
  definition: QuickJSHandle,
  kind: "hooks" | "filters",
  name: string,
): QuickJSHandle | null {
  const container = context.getProp(definition, kind);
  if (context.typeof(container) !== "object") {
    container.dispose();
    return null;
  }
  const handler = context.getProp(container, name);
  container.dispose();
  if (context.typeof(handler) !== "function") {
    handler.dispose();
    return null;
  }
  return handler;
}

function readManifest(session: SandboxSession): PluginManifest {
  const { context, definition } = session;
  context.setProp(context.global, "__edgepress_plugin", definition);
  const evaluated = context.evalCode(
    `JSON.stringify((function (def) {
      return {
        id: String((def && def.id) || ""),
        name: String((def && def.name) || ""),
        version: String((def && def.version) || ""),
        description: String((def && def.description) || ""),
        author: String((def && def.author) || ""),
        minVersion: String((def && def.minVersion) || "1.0.0"),
        permissions: (def && Array.isArray(def.permissions)) ? def.permissions : [],
        hooks: (def && def.hooks && typeof def.hooks === "object") ? Object.keys(def.hooks) : [],
        filters: (def && def.filters && typeof def.filters === "object") ? Object.keys(def.filters) : []
      };
    })(__edgepress_plugin))`,
    "inspect.js",
  );
  if (evaluated.error) {
    const message = errorText(context, evaluated.error);
    evaluated.error.dispose();
    throw new PluginRuntimeError(message);
  }
  const raw = JSON.parse(context.getString(evaluated.value)) as Record<string, unknown>;
  evaluated.value.dispose();

  const id = text(raw.id).trim();
  if (!/^[a-z0-9][a-z0-9-_]{1,39}$/.test(id)) {
    throw new PluginRuntimeError("插件 id 必须为 2-40 位小写字母、数字、- 或 _");
  }
  const name = text(raw.name).trim().slice(0, 80) || id;
  const version = text(raw.version).trim().slice(0, 20) || "1.0.0";
  const permissions = stringList(raw.permissions).slice(0, 20);
  const hooks = stringList(raw.hooks);
  const filters = stringList(raw.filters);

  for (const hook of hooks) {
    if (!(SUPPORTED_HOOKS as readonly string[]).includes(hook)) {
      throw new PluginRuntimeError(`不支持的 Hook：${hook}`);
    }
  }
  for (const filter of filters) {
    if (!(SUPPORTED_FILTERS as readonly string[]).includes(filter)) {
      throw new PluginRuntimeError(`不支持的 Filter：${filter}`);
    }
  }

  return {
    id,
    name,
    version,
    description: text(raw.description).trim().slice(0, 300),
    author: text(raw.author).trim().slice(0, 80),
    entry: "quickjs",
    minVersion: text(raw.minVersion, "1.0.0").slice(0, 20),
    permissions,
    hooks,
    filters,
  };
}

/** Evaluates plugin source and extracts its manifest without executing hooks. */
export async function inspectPluginSource(source: string): Promise<PluginManifest> {
  const result = await runSandbox(source, {}, { id: "inspect", version: "1.0.0" }, readManifest);
  if (result.error || !result.value) {
    throw new PluginRuntimeError(result.error || "无法读取插件清单");
  }
  return result.value;
}

export async function callPluginHook(
  plugin: QuickJSPlugin,
  hook: string,
  payload: Record<string, unknown>,
): Promise<QuickJSExecutionResult> {
  const result = await runSandbox(
    plugin.source,
    plugin.config,
    { id: plugin.id, version: plugin.manifest.version },
    ({ context, host, definition }) => {
      const handler = getHandler(context, definition, "hooks", hook);
      if (!handler) return;
      const payloadHandle = toHandle(context, payload);
      try {
        const called = context.callFunction(handler, context.undefined, host, payloadHandle);
        if (called.error) {
          const message = errorText(context, called.error);
          called.error.dispose();
          throw new PluginRuntimeError(message);
        }
        called.value.dispose();
      } finally {
        payloadHandle.dispose();
        handler.dispose();
      }
    },
  );
  return { logs: result.logs, error: result.error };
}

export async function callPluginFilter(
  plugin: QuickJSPlugin,
  filter: string,
  value: string,
  payload: Record<string, unknown>,
): Promise<QuickJSFilterResult> {
  const result = await runSandbox(
    plugin.source,
    plugin.config,
    { id: plugin.id, version: plugin.manifest.version },
    ({ context, host, definition }) => {
      const handler = getHandler(context, definition, "filters", filter);
      if (!handler) return value;
      const valueHandle = toHandle(context, value);
      const payloadHandle = toHandle(context, payload);
      try {
        const called = context.callFunction(handler, context.undefined, host, valueHandle, payloadHandle);
        if (called.error) {
          const message = errorText(context, called.error);
          called.error.dispose();
          throw new PluginRuntimeError(message);
        }
        const output = handleText(context, called.value);
        called.value.dispose();
        return output.slice(0, QUICKJS_LIMITS.maxFilterBytes);
      } finally {
        valueHandle.dispose();
        payloadHandle.dispose();
        handler.dispose();
      }
    },
  );
  return {
    logs: result.logs,
    error: result.error,
    value: result.error ? value : result.value ?? value,
  };
}
