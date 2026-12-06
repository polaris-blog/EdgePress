import type { PluginManifest } from "./types";
import { resolveConfig, validateConfigSchema } from "../../shared/config";
import { hasNetworkPermission, sourceUsesFetch, type NetworkGateway, type NetworkResponse } from "./network";
import { DATA_PERMISSIONS, hasPermission, sourceUsesSettings, type PluginDataContext } from "./data";
import {
  createVm,
  withAsyncifyLock,
  type VmApi,
  type VmEngineKind,
  type VmHandle,
  type VmLimits,
} from "./vm";

export const QUICKJS_LIMITS: VmLimits & {
  maxSourceBytes: number;
  maxLogs: number;
  maxFilterBytes: number;
} = {
  /** Interrupt-handler budget. Workers freeze Date.now() during CPU work. */
  interruptBudget: 2_000,
  memoryBytes: 8 * 1024 * 1024,
  stackBytes: 512 * 1024,
  /** Wall-clock ceiling per execution; network waits count here, CPU does not. */
  executionTimeoutMs: 30_000,
  maxSourceBytes: 80_000,
  maxLogs: 20,
  maxFilterBytes: 200_000,
};

export const SUPPORTED_HOOKS = [
  "post.beforeCreate",
  "post.beforeUpdate",
  "post.published",
  "post.afterUpdate",
  "post.afterDelete",
  "comment.beforeCreate",
  "comment.created",
  "comment.approved",
  "comment.deleted",
  "comment.replied",
  "system.initialized",
  "system.cacheCleared",
  "system.pluginEnabled",
] as const;

export const SUPPORTED_FILTERS = ["head.afterRender", "footer.afterRender", "post.content"] as const;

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

/** Async host capabilities handed to a plugin execution. */
export interface QuickJSHostContext {
  network?: QuickJSNetworkContext;
  data?: PluginDataContext;
}

export interface QuickJSNetworkContext {
  gateway: NetworkGateway;
}

class PluginRuntimeError extends Error {}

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

/**
 * Async host calls (network and data) need the asyncify engine. Pure-logic
 * plugins stay on the fast sync engine.
 */
function needsAsyncEngine(plugin: QuickJSPlugin): boolean {
  if (hasNetworkPermission(plugin.manifest.permissions)) return true;
  if (DATA_PERMISSIONS.some((permission) => hasPermission(plugin.manifest.permissions, permission))) return true;
  // ctx.settings has no manifest permission but still needs an async host call.
  return sourceUsesSettings(plugin.source);
}

/** Explains why a plugin was rejected instead of paying for a VM it cannot use. */
function missingCapability(plugin: QuickJSPlugin): string | null {
  if (sourceUsesFetch(plugin.source) && !hasNetworkPermission(plugin.manifest.permissions)) {
    return '插件使用了 ctx.fetch 但未声明联网权限：请在 plugin({...}) 的 permissions 中加入 "net:*" 或 "net:<host>"。';
  }
  const required: { token: RegExp; permission: string; label: string }[] = [
    { token: /\bctx\.store\b/, permission: "store", label: "ctx.store" },
    { token: /\bctx\.cache\b/, permission: "cache", label: "ctx.cache" },
    { token: /\bctx\.content\b/, permission: "content.read", label: "ctx.content" },
  ];
  for (const entry of required) {
    if (entry.token.test(plugin.source) && !hasPermission(plugin.manifest.permissions, entry.permission)) {
      return `插件使用了 ${entry.label} 但未声明 ${entry.permission} 权限：请在 permissions 中加入 "${entry.permission}"。`;
    }
  }
  return null;
}

function handleText(vm: VmApi, handle: VmHandle): string {
  try {
    if (vm.typeof(handle) === "string") return vm.getString(handle);
    const dumped = vm.dump(handle);
    if (typeof dumped === "string") return dumped;
    return JSON.stringify(dumped);
  } catch {
    return "（无法序列化的值）";
  }
}

function toHandle(vm: VmApi, value: unknown): VmHandle {
  if (value === null) return vm.null;
  if (value === undefined) return vm.undefined;
  if (typeof value === "string") return vm.newString(value);
  if (typeof value === "number") return vm.newNumber(value);
  if (typeof value === "boolean") return value ? vm.true : vm.false;
  if (Array.isArray(value)) {
    const array = vm.newArray();
    for (let index = 0; index < value.length; index += 1) {
      const child = toHandle(vm, value[index]);
      vm.setProp(array, index, child);
      child.dispose();
    }
    return array;
  }
  if (typeof value === "object") {
    const object = vm.newObject();
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const handle = toHandle(vm, child);
      vm.setProp(object, key, handle);
      handle.dispose();
    }
    return object;
  }
  return vm.undefined;
}

function pushLog(vm: VmApi, logs: QuickJSLog[], level: QuickJSLog["level"], value: VmHandle): void {
  if (logs.length >= QUICKJS_LIMITS.maxLogs) return;
  logs.push({ level, message: truncate(handleText(vm, value), 1000) });
}

interface HostOptions {
  vm: VmApi;
  config: Record<string, unknown>;
  meta: { id: string; version: string };
  logs: QuickJSLog[];
  host?: QuickJSHostContext;
  reject?: (reason: string) => void;
}

/** Wraps an async host implementation into a QuickJS-synchronous function. */
function asyncMethod(
  vm: VmApi,
  name: string,
  run: (args: VmHandle[]) => Promise<unknown>,
): VmHandle {
  return vm.newAsyncFunction(name, async (...args) => {
    const value = await run(args);
    return toHandle(vm, value);
  });
}

function exposeMethods(
  vm: VmApi,
  target: VmHandle,
  methods: Record<string, (args: VmHandle[]) => Promise<unknown>>,
): void {
  for (const [name, run] of Object.entries(methods)) {
    const fn = asyncMethod(vm, name, run);
    vm.setProp(target, name, fn);
    fn.dispose();
  }
}

function createHost(options: HostOptions): VmHandle {
  const { vm, config, meta, logs, host: hostContext, reject } = options;
  const network = hostContext?.network;
  const data = hostContext?.data;
  const host = vm.newObject();
  vm.setProp(host, "id", vm.newString(meta.id));
  vm.setProp(host, "version", vm.newString(meta.version));
  const configHandle = toHandle(vm, config);
  vm.setProp(host, "config", configHandle);
  configHandle.dispose();

  const levels: [string, QuickJSLog["level"]][] = [
    ["log", "info"],
    ["warn", "warn"],
    ["error", "error"],
  ];
  for (const [method, level] of levels) {
    const fn = vm.newFunction(method, (value) => {
      pushLog(vm, logs, level, value);
      return vm.undefined;
    });
    vm.setProp(host, method, fn);
    fn.dispose();
  }

  const consoleObject = vm.newObject();
  for (const [method, level] of levels) {
    const fn = vm.newFunction(method, (value) => {
      pushLog(vm, logs, level, value);
      return vm.undefined;
    });
    vm.setProp(consoleObject, method, fn);
    fn.dispose();
  }
  vm.setProp(vm.global, "console", consoleObject);
  consoleObject.dispose();

  // Synchronous plugins never receive ctx.fetch: without an asyncified host
  // function the VM cannot wait for the network, and a half-working stub would
  // be worse than an explicit "not a function" TypeError.
  if (network && vm.engine === "asyncify") {
    const fetchFn = vm.newAsyncFunction("fetch", async (urlHandle, initHandle) => {
      const url = vm.getString(urlHandle);
      const init = readFetchInit(vm, initHandle);
      const response = await network.gateway.request({
        url,
        method: init.method,
        body: init.body,
        headers: init.headers,
      });
      return responseToHandle(vm, response);
    });
    vm.setProp(host, "fetch", fetchFn);
    fetchFn.dispose();
  }

  if (reject) {
    const rejectFn = vm.newFunction("reject", (reason) => {
      reject(handleText(vm, reason).slice(0, 300));
      return vm.undefined;
    });
    vm.setProp(host, "reject", rejectFn);
    rejectFn.dispose();
  }

  if (data && vm.engine === "asyncify") {
    if (data.enabled.store) {
      const store = vm.newObject();
      exposeMethods(vm, store, {
        get: async (args) => data.store.get(args.length ? vm.dump(args[0]) as string : ""),
        set: async (args) => data.store.set(vm.dump(args[0]) as string, vm.dump(args[1])),
        delete: async (args) => data.store.delete(vm.dump(args[0]) as string),
        keys: async () => data.store.keys(),
      });
      vm.setProp(host, "store", store);
      store.dispose();
    }
    if (data.enabled.cache) {
      const cache = vm.newObject();
      exposeMethods(vm, cache, {
        get: async (args) => data.cache.get(vm.dump(args[0]) as string),
        set: async (args) =>
          data.cache.set(
            vm.dump(args[0]) as string,
            vm.dump(args[1]),
            typeof vm.dump(args[2]) === "number" ? (vm.dump(args[2]) as number) : undefined,
          ),
        delete: async (args) => data.cache.delete(vm.dump(args[0]) as string),
      });
      vm.setProp(host, "cache", cache);
      cache.dispose();
    }
    if (data.enabled.content) {
      const content = vm.newObject();
      exposeMethods(vm, content, {
        getPost: async (args) => data.content.getPost(vm.dump(args[0]) as string),
        listPosts: async (args) => data.content.listPosts(readListOptions(vm, args[0])),
        listCategories: async () => data.content.listCategories(),
        listTags: async () => data.content.listTags(),
      });
      vm.setProp(host, "content", content);
      content.dispose();
    }
    const settings = vm.newObject();
    exposeMethods(vm, settings, {
      get: async (args) => data.settings.get(args.length ? (vm.dump(args[0]) as string) : undefined),
    });
    vm.setProp(host, "settings", settings);
    settings.dispose();
  }

  return host;
}

function readListOptions(vm: VmApi, handle: VmHandle | undefined): {
  page?: number;
  limit?: number;
  category?: string;
  tag?: string;
} {
  if (!handle || vm.typeof(handle) !== "object") return {};
  const dumped = vm.dump(handle);
  if (!dumped || typeof dumped !== "object" || Array.isArray(dumped)) return {};
  const source = dumped as Record<string, unknown>;
  return {
    page: typeof source.page === "number" ? source.page : undefined,
    limit: typeof source.limit === "number" ? source.limit : undefined,
    category: typeof source.category === "string" ? source.category : undefined,
    tag: typeof source.tag === "string" ? source.tag : undefined,
  };
}

interface FetchInit {
  method: string;
  body?: string;
  headers?: Record<string, string>;
}

function readFetchInit(vm: VmApi, handle: VmHandle | undefined): FetchInit {
  if (!handle || vm.typeof(handle) === "undefined" || vm.typeof(handle) === "null") {
    return { method: "GET" };
  }
  let dumped: unknown;
  try {
    dumped = vm.dump(handle);
  } catch {
    return { method: "GET" };
  }
  if (!dumped || typeof dumped !== "object" || Array.isArray(dumped)) return { method: "GET" };
  const source = dumped as { method?: unknown; body?: unknown; headers?: unknown };
  const method = typeof source.method === "string" ? source.method : "GET";
  const body =
    typeof source.body === "string"
      ? source.body
      : source.body && typeof source.body === "object"
        ? JSON.stringify(source.body)
        : undefined;
  const headers: Record<string, string> = {};
  if (source.headers && typeof source.headers === "object" && !Array.isArray(source.headers)) {
    for (const [key, value] of Object.entries(source.headers as Record<string, unknown>)) {
      if (typeof value === "string") headers[key] = value;
      else if (typeof value === "number" || typeof value === "boolean") headers[key] = String(value);
    }
  }
  return { method, body, headers: Object.keys(headers).length ? headers : undefined };
}

function responseToHandle(vm: VmApi, response: NetworkResponse): VmHandle {
  const object = vm.newObject();
  vm.setProp(object, "url", vm.newString(response.url));
  vm.setProp(object, "status", vm.newNumber(response.status));
  vm.setProp(object, "ok", response.ok ? vm.true : vm.false);
  vm.setProp(object, "truncated", response.truncated ? vm.true : vm.false);
  vm.setProp(object, "text", vm.newString(response.text));
  const headers = vm.newObject();
  for (const [key, value] of Object.entries(response.headers)) {
    const handle = vm.newString(value);
    vm.setProp(headers, key, handle);
    handle.dispose();
  }
  vm.setProp(object, "headers", headers);
  headers.dispose();
  const json = toHandle(vm, response.json);
  vm.setProp(object, "json", json);
  json.dispose();
  return object;
}

interface SandboxSession {
  vm: VmApi;
  host: VmHandle;
  definition: VmHandle;
}

interface SandboxOptions {
  source: string;
  config: Record<string, unknown>;
  meta: { id: string; version: string };
  engine: VmEngineKind;
  host?: QuickJSHostContext;
  reject?: (reason: string) => void;
}

/**
 * Creates a fresh VM for one execution. Plugin state must not be reused across
 * requests; the VM is disposed in all paths.
 */
function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function runSandbox<T>(
  options: SandboxOptions,
  task: (session: SandboxSession) => T | Promise<T>,
): Promise<{ value?: T; logs: QuickJSLog[]; error?: string }> {
  const run = () => executeSandbox(options, task);
  return options.engine === "asyncify" ? withAsyncifyLock(run) : run();
}

async function executeSandbox<T>(
  options: SandboxOptions,
  task: (session: SandboxSession) => T | Promise<T>,
): Promise<{ value?: T; logs: QuickJSLog[]; error?: string }> {
  const logs: QuickJSLog[] = [];
  if (options.source.length > QUICKJS_LIMITS.maxSourceBytes) {
    return { logs, error: `插件源码超过 ${QUICKJS_LIMITS.maxSourceBytes} 字符限制` };
  }

  let vm: VmApi | undefined;
  let host: VmHandle | undefined;
  let definition: VmHandle | undefined;

  try {
    vm = await createVm(QUICKJS_LIMITS, options.engine);
    host = createHost({
      vm,
      config: options.config,
      meta: options.meta,
      logs,
      host: options.host,
      reject: options.reject,
    });

    let captured: VmHandle | undefined;
    const register = vm.newFunction("plugin", (value) => {
      if (captured) captured.dispose();
      captured = vm?.dup(value);
      return vm!.undefined;
    });
    vm.setProp(vm.global, "plugin", register);
    register.dispose();

    const evaluated = await vm.eval(options.source, "plugin.js");
    evaluated.dispose();
    if (!captured) throw new PluginRuntimeError("插件必须调用 plugin({...}) 进行注册");
    definition = captured;

    const pending = Promise.resolve(task({ vm, host, definition }));
    // Only network-capable plugins can exceed wall clock; the sync engine is
    // already bounded by the interrupt budget, so it skips the timer entirely.
    const value =
      options.engine === "asyncify"
        ? await withTimeout(
            pending,
            QUICKJS_LIMITS.executionTimeoutMs,
            `插件执行超过 ${Math.round(QUICKJS_LIMITS.executionTimeoutMs / 1000)} 秒上限（含网络等待）。`,
          )
        : await pending;
    return { value, logs };
  } catch (error) {
    const message = vm?.interrupted
      ? "插件执行超出指令预算或时间上限，可能存在死循环或过重的计算"
      : error instanceof Error
        ? error.message
        : String(error);
    return { logs, error: truncate(message, 2000) };
  } finally {
    // An interrupted QuickJS runtime can fail its own GC assertion while
    // shutting down. Never let cleanup replace the original execution result.
    try {
      definition?.dispose();
      host?.dispose();
      vm?.dispose();
    } catch {
      // The isolate will reclaim the failed Wasm heap when the request ends.
    }
  }
}

function getHandler(vm: VmApi, definition: VmHandle, kind: "hooks" | "filters", name: string): VmHandle | null {
  const container = vm.getProp(definition, kind);
  if (vm.typeof(container) !== "object") {
    container.dispose();
    return null;
  }
  const handler = vm.getProp(container, name);
  container.dispose();
  if (vm.typeof(handler) !== "function") {
    handler.dispose();
    return null;
  }
  return handler;
}

async function readManifest(session: SandboxSession): Promise<PluginManifest> {
  const { vm, definition } = session;
  vm.setProp(vm.global, "__edgepress_plugin", definition);
  const script = `JSON.stringify((function (def) {
      return {
        id: String((def && def.id) || ""),
        name: String((def && def.name) || ""),
        version: String((def && def.version) || ""),
        description: String((def && def.description) || ""),
        author: String((def && def.author) || ""),
        minVersion: String((def && def.minVersion) || "1.0.0"),
        permissions: (def && Array.isArray(def.permissions)) ? def.permissions : [],
        hooks: (def && def.hooks && typeof def.hooks === "object") ? Object.keys(def.hooks) : [],
        filters: (def && def.filters && typeof def.filters === "object") ? Object.keys(def.filters) : [],
        settings: (def && def.settings && typeof def.settings === "object" && !Array.isArray(def.settings)) ? def.settings : {},
        defaults: (def && def.defaults && typeof def.defaults === "object" && !Array.isArray(def.defaults)) ? def.defaults : {}
      };
    })(__edgepress_plugin))`;
  const handle = await vm.eval(script, "inspect.js");
  const raw = JSON.parse(vm.getString(handle)) as Record<string, unknown>;
  handle.dispose();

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

  // A malformed settings schema would render a broken admin form, so it is a
  // hard error at install/update time (the author sees the message in the UI).
  const schema = validateConfigSchema(raw.settings);
  if (!schema.ok) {
    throw new PluginRuntimeError(`插件设置项无效：${schema.errors[0]}`);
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
    settings: schema.schema,
    defaults: resolveConfig(schema.schema, raw.defaults),
  };
}

/** Inspects source without executing hooks; always uses the fast sync engine. */
export async function inspectPluginSource(source: string): Promise<PluginManifest> {
  let manifest: PluginManifest | null = null;
  const result = await runSandbox(
    { source, config: {}, meta: { id: "inspect", version: "1.0.0" }, engine: "sync" },
    async (session) => {
      manifest = await readManifest(session);
    },
  );
  if (result.error || !manifest) {
    throw new PluginRuntimeError(result.error || "无法读取插件清单");
  }
  return manifest;
}

export async function callPluginHook(
  plugin: QuickJSPlugin,
  hook: string,
  payload: Record<string, unknown>,
  host?: QuickJSHostContext,
): Promise<QuickJSExecutionResult> {
  const denied = missingCapability(plugin);
  if (denied) return { logs: [], error: denied };
  const engine: VmEngineKind = needsAsyncEngine(plugin) ? "asyncify" : "sync";
  const result = await runSandbox(
    {
      source: plugin.source,
      config: plugin.config,
      meta: { id: plugin.id, version: plugin.manifest.version },
      engine,
      host,
    },
    async ({ vm, host, definition }) => {
      const handler = getHandler(vm, definition, "hooks", hook);
      if (!handler) return;
      const payloadHandle = toHandle(vm, payload);
      try {
        vm.setProp(vm.global, "__ep_handler", handler);
        vm.setProp(vm.global, "__ep_host", host);
        vm.setProp(vm.global, "__ep_payload", payloadHandle);
        const called = await vm.eval("__ep_handler(__ep_host, __ep_payload)", "hook.js");
        called.dispose();
      } finally {
        payloadHandle.dispose();
        handler.dispose();
      }
    },
  );
  return { logs: result.logs, error: result.error };
}

/** Result of a `before*` hook: an optional patch plus an optional rejection. */
export interface QuickJSContentHookResult extends QuickJSExecutionResult {
  value?: unknown;
  rejected?: string;
}

/**
 * Runs a content hook and keeps the handler's return value (a field patch).
 * `ctx.reject(reason)` aborts the save without touching the database.
 */
export async function callPluginContentHook(
  plugin: QuickJSPlugin,
  hook: string,
  payload: Record<string, unknown>,
  host?: QuickJSHostContext,
): Promise<QuickJSContentHookResult> {
  const denied = missingCapability(plugin);
  if (denied) return { logs: [], error: denied };
  const engine: VmEngineKind = needsAsyncEngine(plugin) ? "asyncify" : "sync";
  let rejected: string | null = null;
  const result = await runSandbox(
    {
      source: plugin.source,
      config: plugin.config,
      meta: { id: plugin.id, version: plugin.manifest.version },
      engine,
      host,
      reject: (reason) => {
        if (!rejected) rejected = reason;
      },
    },
    async ({ vm, host: hostHandle, definition }) => {
      const handler = getHandler(vm, definition, "hooks", hook);
      if (!handler) return undefined;
      const payloadHandle = toHandle(vm, payload);
      try {
        vm.setProp(vm.global, "__ep_handler", handler);
        vm.setProp(vm.global, "__ep_host", hostHandle);
        vm.setProp(vm.global, "__ep_payload", payloadHandle);
        const called = await vm.eval("__ep_handler(__ep_host, __ep_payload)", "hook.js");
        const value = vm.dump(called);
        called.dispose();
        return value;
      } finally {
        payloadHandle.dispose();
        handler.dispose();
      }
    },
  );
  return {
    logs: result.logs,
    error: result.error,
    value: result.value,
    rejected: rejected ?? undefined,
  };
}

export async function callPluginFilter(
  plugin: QuickJSPlugin,
  filter: string,
  value: string,
  payload: Record<string, unknown>,
  host?: QuickJSHostContext,
): Promise<QuickJSFilterResult> {
  const denied = missingCapability(plugin);
  if (denied) return { logs: [], error: denied, value };
  const engine: VmEngineKind = needsAsyncEngine(plugin) ? "asyncify" : "sync";
  const result = await runSandbox(
    {
      source: plugin.source,
      config: plugin.config,
      meta: { id: plugin.id, version: plugin.manifest.version },
      engine,
      host,
    },
    async ({ vm, host, definition }) => {
      const handler = getHandler(vm, definition, "filters", filter);
      if (!handler) return value;
      const valueHandle = toHandle(vm, value);
      const payloadHandle = toHandle(vm, payload);
      try {
        vm.setProp(vm.global, "__ep_handler", handler);
        vm.setProp(vm.global, "__ep_host", host);
        vm.setProp(vm.global, "__ep_value", valueHandle);
        vm.setProp(vm.global, "__ep_payload", payloadHandle);
        const called = await vm.eval("__ep_handler(__ep_host, __ep_value, __ep_payload)", "filter.js");
        const output = handleText(vm, called);
        called.dispose();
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
