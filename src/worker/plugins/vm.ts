/**
 * Sandbox VM layer with two interchangeable engines:
 *
 * - `sync` (default): @cf-wasm/quickjs, the fast prebuilt sync wasm. Used for
 *   the manifest inspector and every plugin whose source never calls
 *   `ctx.fetch`, so ordinary sites never pay the asyncify penalty.
 * - `asyncify`: quickjs-emscripten's asyncify build. Host functions may return
 *   Promises, which lets `ctx.fetch` suspend the VM while the Worker awaits the
 *   network. Slower (~40% of sync) and ships a second wasm, so it is imported
 *   lazily and only for plugins that actually use the network.
 *
 * Both engines are wrapped in the same small `VmApi` so plugin host code,
 * handle conversion and error handling are written once.
 */
import {
  getQuickJSWASMModule,
  type QuickJSContext as SyncContext,
  type QuickJSRuntime as SyncRuntime,
  type QuickJSWASMModule,
} from "@cf-wasm/quickjs";
import {
  newQuickJSAsyncWASMModuleFromVariant,
  newVariant,
  type QuickJSAsyncContext,
  type QuickJSAsyncRuntime,
  type QuickJSAsyncWASMModule,
  type QuickJSHandle,
} from "quickjs-emscripten-core";

export type VmEngineKind = "sync" | "asyncify";

export interface VmHandle {
  dispose(): void;
}

export interface VmApi {
  readonly engine: VmEngineKind;
  readonly undefined: VmHandle;
  readonly null: VmHandle;
  readonly true: VmHandle;
  readonly false: VmHandle;
  readonly global: VmHandle;
  readonly interrupted: boolean;
  newString(value: string): VmHandle;
  newNumber(value: number): VmHandle;
  newObject(): VmHandle;
  newArray(): VmHandle;
  newFunction(name: string, fn: (...args: VmHandle[]) => VmHandle): VmHandle;
  newAsyncFunction(name: string, fn: (...args: VmHandle[]) => Promise<VmHandle>): VmHandle;
  dup(handle: VmHandle): VmHandle;
  setProp(target: VmHandle, key: string | number, value: VmHandle): void;
  getProp(target: VmHandle, key: string): VmHandle;
  /** Evaluates code and resolves Promise results, so `await` inside the plugin works. */
  eval(code: string, filename: string): Promise<VmHandle>;
  getString(handle: VmHandle): string;
  dump(handle: VmHandle): unknown;
  typeof(handle: VmHandle): string;
  dispose(): void;
}

export interface VmLimits {
  memoryBytes: number;
  stackBytes: number;
  interruptBudget: number;
  /** Wall-clock ceiling; network waits are idle time, not CPU time. */
  executionTimeoutMs: number;
}

let syncModulePromise: Promise<QuickJSWASMModule> | null = null;
let asyncModulePromise: Promise<QuickJSAsyncWASMModule> | null = null;

function loadSyncModule(): Promise<QuickJSWASMModule> {
  if (!syncModulePromise) syncModulePromise = getQuickJSWASMModule();
  return syncModulePromise;
}

/**
 * Workers cannot compile wasm from bytes, so the module is precompiled by
 * wrangler's CompiledWasm rule (`scripts/prepare-wasm.mjs` copies it into the
 * project so esbuild can see it). Unit tests run in Node, where a `.wasm`
 * import is not a module; the base variant then loads its own file from disk.
 */
async function loadAsyncModule(): Promise<QuickJSAsyncWASMModule> {
  if (!asyncModulePromise) {
    asyncModulePromise = (async () => {
      const baseVariant = (await import("@jitl/quickjs-wasmfile-release-asyncify")).default;
      let variant = baseVariant;
      try {
        const imported = (await import("../vendor/quickjs-asyncify.wasm")) as { default: unknown };
        if (imported.default instanceof WebAssembly.Module) {
          variant = newVariant(baseVariant, { wasmModule: imported.default });
        }
      } catch {
        variant = baseVariant;
      }
      return newQuickJSAsyncWASMModuleFromVariant(variant);
    })();
  }
  return asyncModulePromise;
}

export async function createVm(limits: VmLimits, kind: VmEngineKind = "sync"): Promise<VmApi> {
  return kind === "asyncify" ? createAsyncVm(limits) : createSyncVm(limits);
}

/**
 * Asyncify keeps a single suspend stack per WebAssembly module, so two plugin
 * executions in one isolate must never overlap: a concurrent `ctx.fetch` would
 * unwind the stack that belongs to another request. Executions are therefore
 * serialised per isolate (hook calls are already sequential).
 */
let asyncifyQueue: Promise<unknown> = Promise.resolve();

export function withAsyncifyLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = asyncifyQueue;
  let release!: () => void;
  asyncifyQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  return previous.then(
    () => task(),
    () => task(),
  ).finally(release) as Promise<T>;
}

async function createSyncVm(limits: VmLimits): Promise<VmApi> {
  const QuickJS = await loadSyncModule();
  const runtime = QuickJS.newRuntime();
  applyRuntimeLimits(runtime, limits);
  const state = { interrupted: false };
  applyInterruptHandler(runtime, limits, state);
  const context = runtime.newContext();
  return wrapSyncContext(context, runtime, state);
}

async function createAsyncVm(limits: VmLimits): Promise<VmApi> {
  const QuickJS = await loadAsyncModule();
  const runtime = QuickJS.newRuntime();
  applyRuntimeLimits(runtime, limits);
  const state = { interrupted: false };
  applyInterruptHandler(runtime, limits, state);
  const context = runtime.newContext();
  return wrapAsyncContext(context, runtime, state);
}

interface RuntimeLike {
  setMemoryLimit(bytes: number): void;
  setMaxStackSize(bytes: number): void;
  setInterruptHandler(handler: () => boolean): void;
}

interface RuntimeState {
  interrupted: boolean;
}

function applyRuntimeLimits(runtime: RuntimeLike, limits: VmLimits): void {
  runtime.setMemoryLimit(limits.memoryBytes);
  runtime.setMaxStackSize(limits.stackBytes);
}

function applyInterruptHandler(runtime: RuntimeLike, limits: VmLimits, state: RuntimeState): void {
  let ticks = 0;
  runtime.setInterruptHandler(() => {
    ticks += 1;
    if (ticks > limits.interruptBudget) {
      state.interrupted = true;
      return true;
    }
    return false;
  });
}

function safeDispose(value: { dispose(): void } | undefined): void {
  try {
    value?.dispose();
  } catch {
    // An interrupted runtime can fail its own GC assertion while shutting down.
  }
}

function wrapSyncContext(context: SyncContext, runtime: SyncRuntime, state: RuntimeState): VmApi {
  return {
    engine: "sync",
    get undefined() {
      return context.undefined;
    },
    get null() {
      return context.null;
    },
    get true() {
      return context.true;
    },
    get false() {
      return context.false;
    },
    get global() {
      return context.global;
    },
    get interrupted() {
      return state.interrupted;
    },
    newString: (value) => context.newString(value),
    newNumber: (value) => context.newNumber(value),
    newObject: () => context.newObject(),
    newArray: () => context.newArray(),
    newFunction: (name, fn) =>
      context.newFunction(name, function (...args: QuickJSHandle[]) {
        return fn(...args) as unknown as QuickJSHandle;
      }),
    newAsyncFunction: (name) =>
      context.newFunction(name, () => {
        throw new Error("该插件未启用联网能力，宿主不支持异步函数。");
      }),
    dup: (handle) => (handle as QuickJSHandle).dup(),
    setProp: (target, key, value) => context.setProp(target as QuickJSHandle, key, value as QuickJSHandle),
    getProp: (target, key) => context.getProp(target as QuickJSHandle, key),
    eval: async (code, filename) => {
      const result = context.evalCode(code, filename);
      if (result.error) {
        const message = dumpError(context, result.error);
        safeDispose(result.error);
        throw new Error(message);
      }
      return result.value;
    },
    getString: (handle) => context.getString(handle as QuickJSHandle),
    dump: (handle) => context.dump(handle as QuickJSHandle),
    typeof: (handle) => context.typeof(handle as QuickJSHandle),
    dispose: () => {
      safeDispose(context);
      safeDispose(runtime);
    },
  };
}

function wrapAsyncContext(
  context: QuickJSAsyncContext,
  runtime: QuickJSAsyncRuntime,
  state: RuntimeState,
): VmApi {
  return {
    engine: "asyncify",
    get undefined() {
      return context.undefined;
    },
    get null() {
      return context.null;
    },
    get true() {
      return context.true;
    },
    get false() {
      return context.false;
    },
    get global() {
      return context.global;
    },
    get interrupted() {
      return state.interrupted;
    },
    newString: (value) => context.newString(value),
    newNumber: (value) => context.newNumber(value),
    newObject: () => context.newObject(),
    newArray: () => context.newArray(),
    newFunction: (name, fn) =>
      context.newFunction(name, function (...args: QuickJSHandle[]) {
        return fn(...args) as unknown as QuickJSHandle;
      }),
    newAsyncFunction: (name, fn) =>
      context.newAsyncifiedFunction(name, async function (...args: QuickJSHandle[]) {
        return (await fn(...args)) as unknown as QuickJSHandle;
      }),
    dup: (handle) => (handle as QuickJSHandle).dup(),
    setProp: (target, key, value) => context.setProp(target as QuickJSHandle, key, value as QuickJSHandle),
    getProp: (target, key) => context.getProp(target as QuickJSHandle, key),
    eval: async (code, filename) => {
      // evalCodeAsync drives every asyncify suspend (ctx.fetch) and returns once
      // the script's synchronous path is done. `ctx.fetch` therefore behaves
      // like a synchronous function inside QuickJS.
      const result = await context.evalCodeAsync(code, filename);
      if (result.error) {
        const message = dumpError(context, result.error);
        safeDispose(result.error);
        throw new Error(message);
      }
      const handle = result.value as QuickJSHandle;
      // A thenable here means the plugin used async/await. Its continuation
      // would run from the host job queue, re-entering wasm while asyncify is
      // suspended and corrupting the module heap. Reject it with guidance.
      let thenable = false;
      try {
        const thenHandle = context.getProp(handle, "then");
        thenable = context.typeof(thenHandle) === "function";
        thenHandle.dispose();
      } catch {
        thenable = false;
      }
      if (thenable) {
        safeDispose(handle);
        throw new Error(
          "插件 Hook/Filter 必须使用同步写法：ctx.fetch 直接返回结果，请不要使用 async/await 或返回 Promise。",
        );
      }
      return handle;
    },
    getString: (handle) => context.getString(handle as QuickJSHandle),
    dump: (handle) => context.dump(handle as QuickJSHandle),
    typeof: (handle) => context.typeof(handle as QuickJSHandle),
    dispose: () => {
      safeDispose(context);
      safeDispose(runtime);
    },
  };
}

function dumpError(context: SyncContext | QuickJSAsyncContext, handle: QuickJSHandle): string {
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
