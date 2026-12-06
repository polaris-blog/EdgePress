import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Banner,
  Button,
  Dialog,
  InputArea,
  LayerCard,
  Loader,
  Switch,
} from "@cloudflare/kumo";
import {
  ArrowClockwise,
  ClockCounterClockwise,
  Code,
  PencilSimple,
  Plus,
  PuzzlePiece,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ConfigField } from "../components/ConfigField";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatDateTime, relativeTime } from "../lib/format";
import type { ConfigValue, PluginInfo, PluginLog, ThemeSetting } from "../lib/types";

type ConfigValues = Record<string, ConfigValue>;

/** Keys that look like credentials are masked in the derived fallback form. */
const SECRET_KEY = /token|secret|password|apikey|api_key|credential/i;

function derivedSetting(key: string, value: ConfigValue): ThemeSetting {
  if (Array.isArray(value)) return { type: "images", label: key, default: value };
  const type = typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "text";
  return { type, label: key, default: value };
}

interface PluginsResponse {
  items: PluginInfo[];
  stats: { total: number; enabled: number; errors: number };
  logs: PluginLog[];
  runtime: {
    engine: string;
    engines?: { sync: string; asyncify: string };
    interruptBudget: number;
    memoryLimitBytes: number;
    executionTimeoutMs?: number;
    networkAccess: boolean;
    dataPermissions?: string[];
    network?: {
      mode: string;
      maxRequests: number;
      timeoutMs: number;
      maxResponseBytes: number;
      maxRedirects: number;
    };
    databaseAccess: boolean;
    note: string;
  };
  siteInitialized: boolean;
}

type PluginDetail = PluginInfo & { source: string };

const PLUGIN_TEMPLATE = `// QuickJS 插件示例
// 可用 API：ctx.log / ctx.warn / ctx.error、ctx.config、payload
// 可选权限（声明后才会启用对应 API，并自动切换到 asyncify 引擎）：
//   "net:*"  → ctx.fetch      "store" → ctx.store
//   "cache"  → ctx.cache      "content.read" → ctx.content
plugin({
  id: "my-plugin",
  name: "My Plugin",
  version: "1.0.0",
  description: "说明这个插件做什么。",
  author: "Your Name",
  permissions: [],
  hooks: {
    "post.published": (ctx, payload) => {
      ctx.log("文章已发布：" + payload.post.title);
    }
  },
  filters: {}
});
`;

export default function PluginsPage() {
  const toast = useToast();
  const [data, setData] = useState<PluginsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [configPlugin, setConfigPlugin] = useState<PluginInfo | null>(null);
  const [configValues, setConfigValues] = useState<ConfigValues>({});
  const [saving, setSaving] = useState(false);
  const [logsPlugin, setLogsPlugin] = useState<PluginInfo | null>(null);
  const [logs, setLogs] = useState<PluginLog[]>([]);
  const [logsBusy, setLogsBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PluginInfo | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorId, setEditorId] = useState<string | null>(null);
  const [source, setSource] = useState(PLUGIN_TEMPLATE);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceSaving, setSourceSaving] = useState(false);
  const [sourceError, setSourceError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<PluginsResponse>("/admin/plugins"));
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "加载插件失败", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggle(plugin: PluginInfo) {
    setBusy(plugin.id);
    try {
      await api(`/admin/plugins/${plugin.id}`, {
        method: "PATCH",
        body: { status: plugin.status === "enabled" ? "disabled" : "enabled" },
      });
      toast(plugin.status === "enabled" ? "插件已停用" : "插件已启用");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "操作失败", "error");
    } finally {
      setBusy("");
    }
  }

  function openNew() {
    setEditorId(null);
    setSource(PLUGIN_TEMPLATE);
    setSourceError("");
    setEditorOpen(true);
  }

  async function openEditor(plugin: PluginInfo) {
    setEditorId(plugin.id);
    setSourceError("");
    setSourceLoading(true);
    setEditorOpen(true);
    try {
      const detail = await api<PluginDetail>(`/admin/plugins/${plugin.id}`);
      setSource(detail.source || "");
    } catch (cause) {
      setSourceError(cause instanceof ApiError ? cause.message : "读取插件源码失败");
    } finally {
      setSourceLoading(false);
    }
  }

  async function saveSource() {
    setSourceSaving(true);
    setSourceError("");
    try {
      await api(editorId ? `/admin/plugins/${editorId}/source` : "/admin/plugins", {
        method: editorId ? "PUT" : "POST",
        body: { source },
      });
      toast(editorId ? "插件源码已更新" : "插件已安装");
      setEditorOpen(false);
      await load();
    } catch (cause) {
      setSourceError(cause instanceof ApiError ? cause.message : "保存插件失败");
    } finally {
      setSourceSaving(false);
    }
  }

  function openConfig(plugin: PluginInfo) {
    setConfigPlugin(plugin);
    const schema = plugin.manifest?.settings ?? {};
    const stored = plugin.config ?? {};
    const initial: ConfigValues = {};
    for (const [key, setting] of Object.entries(schema)) {
      const value = stored[key];
      initial[key] =
        typeof value === "string" || typeof value === "number" || typeof value === "boolean"
          ? value
          : setting.default;
    }
    // Plugins without a declared schema keep their existing flat values so the
    // JSON editor can be replaced without making the config read-only.
    if (!Object.keys(schema).length) {
      for (const [key, value] of Object.entries(stored)) {
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
          initial[key] = value;
        }
      }
    }
    setConfigValues(initial);
  }

  async function saveConfig() {
    if (!configPlugin) return;
    setSaving(true);
    try {
      await api(`/admin/plugins/${configPlugin.id}/config`, { method: "PUT", body: { config: configValues } });
      toast("插件配置已保存");
      setConfigPlugin(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  async function openLogs(plugin: PluginInfo) {
    setLogsPlugin(plugin);
    setLogsBusy(true);
    try {
      setLogs(await api(`/admin/plugins/logs/all?pluginId=${encodeURIComponent(plugin.id)}`));
    } catch {
      setLogs([]);
    } finally {
      setLogsBusy(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/plugins/${deleteTarget.id}`, { method: "DELETE" });
      toast("插件已卸载");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "卸载失败", "error");
    }
  }

  // Declared schema first; plugins without one fall back to the shape of their
  // stored config, so the JSON editor could be removed without locking values.
  const configFields: { key: string; setting: ThemeSetting; secret: boolean }[] = (() => {
    const schema = configPlugin?.manifest?.settings ?? {};
    const declared = Object.entries(schema).map(([key, setting]) => ({
      key,
      setting,
      secret: setting.type === "text" && SECRET_KEY.test(key),
    }));
    if (declared.length) return declared;
    return Object.entries(configValues).map(([key, value]) => ({
      key,
      setting: derivedSetting(key, value),
      secret: SECRET_KEY.test(key),
    }));
  })();

  const memoryMb = data ? Math.round(data.runtime.memoryLimitBytes / 1024 / 1024) : 8;
  const network = data?.runtime.network;
  const networkNote = (() => {
    if (!network) return "";
    const timeout = Math.round(network.timeoutMs / 1000);
    const responseMb = Math.round((network.maxResponseBytes / 1024 / 1024) * 10) / 10;
    return ` 插件联网已开放：使用 ctx.fetch 的插件自动切换 asyncify 引擎，可访问任意 http/https 地址；单次最多 ${network.maxRequests} 个请求、${timeout} 秒超时、响应上限 ${responseMb}MB。`;
  })();

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="插件"
        description="插件源码在 QuickJS Wasm 沙箱中执行，可即时安装、编辑和停用，不需要重新部署 Worker。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Button variant="primary" icon={<Plus size={15} />} onClick={openNew}>
              新建插件
            </Button>
          </>
        }
      />

      {data && (
        <Banner
          variant="secondary"
          icon={<Code size={18} />}
          title="QuickJS 插件运行时"
          description={`${data.runtime.note} 单次执行指令预算 ${data.runtime.interruptBudget} 次中断、内存上限 ${memoryMb}MB，插件之间上下文隔离。${networkNote}`}
        />
      )}

      {data && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge variant="neutral">共 {data.stats.total} 个插件</Badge>
          <Badge variant="success">{data.stats.enabled} 个启用</Badge>
          {data.stats.errors > 0 && <Badge variant="error">{data.stats.errors} 条错误日志</Badge>}
          <span className="text-kumo-subtle">插件保存在 D1，源码修改即时生效；不需要重新部署。</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-kumo-subtle">
          <Loader /> 加载插件…
        </div>
      ) : (data?.items.length ?? 0) === 0 ? (
        <LayerCard className="flex flex-col items-center gap-3 px-6 py-14 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-kumo-tint text-kumo-brand">
            <PuzzlePiece size={24} />
          </span>
          <h2 className="text-base font-semibold text-kumo-strong">还没有插件</h2>
          <p className="max-w-md text-xs leading-relaxed text-kumo-subtle">
            创建一个 QuickJS 插件，或从已有插件源码开始。插件只能访问受限的宿主 API，不会接触 D1、KV、R2 或 Secrets。
          </p>
          <Button variant="primary" icon={<Plus size={15} />} onClick={openNew}>
            新建第一个插件
          </Button>
        </LayerCard>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data?.items.map((plugin) => (
            <LayerCard key={plugin.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-kumo-tint text-kumo-brand">
                    <PuzzlePiece size={20} />
                  </span>
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-kumo-strong">
                      {plugin.name}
                      {plugin.status === "enabled" && (
                        <Badge variant="success" appearance="dot">
                          运行中
                        </Badge>
                      )}
                    </h2>
                    <p className="mt-0.5 text-[11px] text-kumo-subtle">
                      v{plugin.version} · {plugin.author || "未知作者"} · QuickJS
                    </p>
                  </div>
                </div>
                <Switch
                  checked={plugin.status === "enabled"}
                  onClick={() => toggle(plugin)}
                  disabled={busy === plugin.id}
                  aria-label={`启用 ${plugin.name}`}
                />
              </div>
              <p className="mt-3 min-h-[36px] text-xs leading-relaxed text-kumo-subtle">{plugin.description}</p>

              <div className="mt-3 flex flex-wrap gap-1">
                {(plugin.manifest?.permissions ?? []).map((permission) => (
                  <span key={permission} className="rounded bg-kumo-recessed px-1.5 py-0.5 text-[10px] text-kumo-warning">
                    {permission}
                  </span>
                ))}
                {(plugin.manifest?.hooks ?? []).map((hook) => (
                  <span key={hook} className="rounded bg-kumo-tint px-1.5 py-0.5 text-[10px] text-kumo-subtle">
                    {hook}
                  </span>
                ))}
                {(plugin.manifest?.filters ?? []).map((filter) => (
                  <span key={filter} className="rounded bg-kumo-tint px-1.5 py-0.5 text-[10px] text-kumo-subtle">
                    {filter}
                  </span>
                ))}
              </div>

              {plugin.lastError && (
                <div className="mt-3 flex items-start gap-2 rounded-md bg-kumo-danger-tint px-2.5 py-2 text-[11px] text-kumo-danger">
                  <WarningCircle size={14} className="mt-0.5 flex-none" />
                  <span className="line-clamp-2">{plugin.lastError}</span>
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-kumo-line pt-3">
                <Button size="sm" variant="secondary" icon={<PencilSimple size={14} />} onClick={() => openEditor(plugin)}>
                  编辑代码
                </Button>
                <Button size="sm" variant="ghost" icon={<Code size={14} />} onClick={() => openConfig(plugin)}>
                  配置
                </Button>
                <Button size="sm" variant="ghost" icon={<ClockCounterClockwise size={14} />} onClick={() => openLogs(plugin)}>
                  日志
                </Button>
                {plugin.status !== "enabled" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash size={14} />}
                    onClick={() => setDeleteTarget(plugin)}
                  >
                    卸载
                  </Button>
                )}
                <span className="ml-auto text-[10px] text-kumo-inactive">
                  {plugin.sourceLength} 字符 · {formatDateTime(plugin.installedAt)}
                </span>
              </div>
            </LayerCard>
          ))}
        </div>
      )}

      <Dialog.Root open={editorOpen} onOpenChange={(open) => !open && setEditorOpen(false)}>
        <Dialog size="xl" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            {editorId ? `编辑插件 · ${editorId}` : "新建 QuickJS 插件"}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs leading-relaxed text-kumo-subtle">
            源码必须调用 <code className="rounded bg-kumo-tint px-1">plugin({"{ id, hooks, filters }"})</code> 注册。
            插件运行在隔离上下文，支持同步逻辑；不提供 fetch、D1、KV、R2 或 Secrets。
          </Dialog.Description>
          {sourceError && <Banner variant="alert" className="mt-4" title="插件校验失败" description={sourceError} />}
          {sourceLoading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-xs text-kumo-subtle">
              <Loader /> 读取源码…
            </div>
          ) : (
            <InputArea
              label="插件源码"
              value={source}
              onChange={(event) => setSource(event.target.value)}
              minRows={18}
              maxRows={32}
              autoResize
              className="mt-4 min-h-[400px] w-full font-mono text-xs"
            />
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={sourceSaving} onClick={saveSource} disabled={sourceLoading}>
              保存
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <Dialog.Root open={Boolean(configPlugin)} onOpenChange={(open) => !open && setConfigPlugin(null)}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            插件配置 · {configPlugin?.name}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            配置保存在 D1，插件通过 <code className="rounded bg-kumo-tint px-1">ctx.config</code> 读取。字段来自插件源码中的{" "}
            <code className="rounded bg-kumo-tint px-1">settings</code> 声明。
          </Dialog.Description>
          {configFields.length === 0 ? (
            <p className="mt-4 rounded-lg border border-dashed border-kumo-line px-4 py-6 text-center text-xs text-kumo-subtle">
              该插件没有声明可配置项。在插件源码的 <code className="ep-mono">plugin({"{ settings }"})</code>{" "}
              中声明后会显示为表单。
            </p>
          ) : (
            <div className="mt-4 flex max-h-[60vh] flex-col gap-3 overflow-y-auto pr-1">
              {configFields.map(({ key, setting, secret }) => (
                <ConfigField
                  key={key}
                  settingKey={key}
                  setting={setting}
                  value={configValues[key] ?? setting.default}
                  secret={secret}
                  onChange={(value) => setConfigValues((current) => ({ ...current, [key]: value }))}
                />
              ))}
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfigPlugin(null)}>
              取消
            </Button>
            <Button variant="primary" loading={saving} onClick={saveConfig} disabled={configFields.length === 0}>
              保存
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <Dialog.Root open={Boolean(logsPlugin)} onOpenChange={(open) => !open && setLogsPlugin(null)}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            插件日志 · {logsPlugin?.name}
          </Dialog.Title>
          <div className="mt-4 max-h-[420px] overflow-y-auto rounded-lg border border-kumo-line">
            {logsBusy ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-kumo-subtle">
                <Loader size="sm" /> 加载中…
              </div>
            ) : logs.length === 0 ? (
              <div className="py-10 text-center text-xs text-kumo-subtle">暂无日志。</div>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="flex items-start gap-2 border-b border-kumo-line px-3 py-2 text-[11px] last:border-0">
                  <span
                    className={`mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                      log.level === "error"
                        ? "bg-kumo-danger-tint text-kumo-danger"
                        : log.level === "warn"
                          ? "bg-kumo-warning-tint text-kumo-warning"
                          : "bg-kumo-tint text-kumo-subtle"
                    }`}
                  >
                    {log.level}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-kumo-default">{log.message}</span>
                  <span className="flex-none text-kumo-inactive">{relativeTime(log.created_at)}</span>
                </div>
              ))
            )}
          </div>
          <div className="mt-4 flex justify-between">
            <Button
              variant="ghost"
              onClick={async () => {
                await api("/admin/plugins/logs/all", { method: "DELETE" });
                setLogs([]);
                toast("日志已清空");
              }}
            >
              清空全部日志
            </Button>
            <Button variant="secondary" onClick={() => setLogsPlugin(null)}>
              关闭
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="卸载插件"
        description={`确定卸载“${deleteTarget?.name}”吗？插件源码、配置与日志将一起删除。`}
        confirmLabel="卸载"
        onConfirm={remove}
      />
    </div>
  );
}
