import { useCallback, useEffect, useState } from "react";
import { Badge, Button, LayerCard, Loader, Table } from "@cloudflare/kumo";
import {
  ArrowClockwise,
  Database,
  HardDrives,
  Plugs,
  PuzzlePiece,
  SealCheck,
  WarningCircle,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ErrorState } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatBytes, formatDateTime } from "../lib/format";
import type { SystemData } from "../lib/types";

function BindingCard({
  title,
  bound,
  ok,
  detail,
  icon,
}: {
  title: string;
  bound: boolean;
  ok: boolean;
  detail: string;
  icon: React.ReactNode;
}) {
  return (
    <LayerCard className="p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-kumo-tint text-kumo-brand">{icon}</span>
        <Badge variant={!bound ? "neutral" : ok ? "success" : "error"} appearance="dot">
          {!bound ? "未绑定" : ok ? "正常" : "异常"}
        </Badge>
      </div>
      <p className="mt-3 text-sm font-medium text-kumo-strong">{title}</p>
      <p className="mt-0.5 text-[11px] text-kumo-subtle">{detail}</p>
    </LayerCard>
  );
}

export default function SystemPage() {
  const toast = useToast();
  const [data, setData] = useState<SystemData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api<SystemData>("/admin/system"));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载系统状态失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function rebuildHtml() {
    setRebuilding(true);
    let rebuilt = 0;
    let cursor = 0;
    try {
      // The API rebuilds a capped batch per call to stay inside Worker limits.
      for (let guard = 0; guard < 200; guard += 1) {
        const result = await api<{ rebuilt: number; cursor: number; remaining: number }>(
          `/admin/system/rebuild-html?cursor=${cursor}`,
          { method: "POST" },
        );
        rebuilt += result.rebuilt;
        cursor = result.cursor;
        if (!result.remaining) break;
      }
      toast(`已重建 ${rebuilt} 篇内容的 HTML`);
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "重建失败", "error");
    } finally {
      setRebuilding(false);
    }
  }

  async function publishDue() {
    setPublishing(true);
    try {
      const result = await api<{ published: number }>("/admin/system/publish-due", { method: "POST" });
      toast(`已发布 ${result.published} 篇到期文章`);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "操作失败", "error");
    } finally {
      setPublishing(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="系统状态" />
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-kumo-subtle">
          <Loader /> 读取 Cloudflare 绑定状态…
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="系统状态" />
        <ErrorState message={error || "无数据"} onRetry={load} />
      </div>
    );
  }

  const bindings = data.bindings;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="系统状态"
        description="绑定状态、迁移记录与最近日志均来自实际运行环境。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Button variant="secondary" loading={rebuilding} onClick={rebuildHtml}>
              重建内容 HTML
            </Button>
            <Button variant="secondary" loading={publishing} onClick={publishDue}>
              发布到期文章
            </Button>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <BindingCard
          title="D1 数据库"
          bound={bindings.database.bound}
          ok={bindings.database.ok}
          detail={bindings.database.ok ? `查询延迟 ${bindings.database.latencyMs} ms` : bindings.database.error || "连接失败"}
          icon={<Database size={17} />}
        />
        <BindingCard
          title="KV 缓存"
          bound={bindings.kv.bound}
          ok={bindings.kv.ok}
          detail={bindings.kv.bound ? "配置与热点数据缓存" : "自动降级为无缓存模式"}
          icon={<SealCheck size={17} />}
        />
        <BindingCard
          title="R2 存储"
          bound={bindings.r2.bound}
          ok={bindings.r2.ok}
          detail={bindings.r2.bound ? formatBytes(data.content.media.bytes) : "媒体上传不可用"}
          icon={<HardDrives size={17} />}
        />
        <BindingCard
          title="QuickJS 插件"
          bound={bindings.pluginRuntime.available}
          ok={bindings.pluginRuntime.available}
          detail={bindings.pluginRuntime.available ? "内置 Wasm 沙箱，插件源码即时生效" : "运行时不可用"}
          icon={<Plugs size={17} />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <LayerCard className="p-5">
          <h2 className="text-sm font-semibold text-kumo-strong">运行时</h2>
          <dl className="mt-3 flex flex-col gap-2 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">EdgePress</dt>
              <dd className="ep-mono text-kumo-default">v{data.version}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">环境</dt>
              <dd className="text-kumo-default">{data.environment}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">当前主题</dt>
              <dd className="truncate text-kumo-default">
                {data.theme.name} {data.theme.version}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">内容</dt>
              <dd className="text-kumo-default">
                {data.content.posts} 文章 / {data.content.pages} 页面
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">评论</dt>
              <dd className="text-kumo-default">
                {data.content.comments.total}（待审 {data.content.comments.pending}）
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-kumo-subtle">插件</dt>
              <dd className="text-kumo-default">
                {data.plugins.enabled}/{data.plugins.total} 启用
              </dd>
            </div>
          </dl>
          <div className="mt-4 flex items-start gap-2 rounded-md bg-kumo-recessed p-2.5 text-[11px] leading-relaxed text-kumo-subtle">
            <WarningCircle size={14} className="mt-0.5 flex-none" />
            {data.deployment.note}
          </div>
        </LayerCard>

        <LayerCard className="p-0 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-kumo-line px-5 py-3">
            <h2 className="text-sm font-semibold text-kumo-strong">数据库迁移</h2>
            <Badge variant={data.migrations.pending.length ? "warning" : "success"}>
              {data.migrations.pending.length ? `${data.migrations.pending.length} 个待执行` : "全部已应用"}
            </Badge>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>版本</Table.Head>
                  <Table.Head>名称</Table.Head>
                  <Table.Head>应用时间</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data.migrations.applied.map((migration) => (
                  <Table.Row key={migration.id}>
                    <Table.Cell>
                      <span className="ep-mono text-xs text-kumo-brand">{migration.id}</span>
                    </Table.Cell>
                    <Table.Cell className="text-xs text-kumo-default">{migration.name}</Table.Cell>
                    <Table.Cell className="text-xs text-kumo-subtle">{formatDateTime(migration.applied_at)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
          {data.migrations.error && (
            <p className="border-t border-kumo-line px-5 py-2 text-xs text-kumo-danger">{data.migrations.error}</p>
          )}
        </LayerCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <LayerCard className="p-0">
          <div className="border-b border-kumo-line px-5 py-3">
            <h2 className="text-sm font-semibold text-kumo-strong">最近操作审计</h2>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {data.auditLogs.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-kumo-subtle">暂无记录。</p>
            ) : (
              data.auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="flex items-start justify-between gap-3 border-b border-kumo-line px-5 py-2.5 text-[11px] last:border-0"
                >
                  <div className="min-w-0">
                    <span className="ep-mono text-kumo-brand">{log.action}</span>
                    <span className="ml-2 text-kumo-default">{log.detail || log.target_type}</span>
                    <span className="block text-kumo-inactive">
                      {log.user_name ?? "系统"} · {log.ip || "no-ip"}
                    </span>
                  </div>
                  <span className="flex-none text-kumo-inactive">{formatDateTime(log.created_at)}</span>
                </div>
              ))
            )}
          </div>
        </LayerCard>

        <LayerCard className="p-0">
          <div className="flex items-center justify-between border-b border-kumo-line px-5 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-kumo-strong">
              <PuzzlePiece size={15} /> 插件日志
            </h2>
            <Badge variant={data.plugins.errors ? "error" : "neutral"}>{data.plugins.errors} 条错误</Badge>
          </div>
          <div className="max-h-[360px] overflow-y-auto">
            {data.pluginLogs.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-kumo-subtle">暂无插件日志。</p>
            ) : (
              data.pluginLogs.map((log) => (
                <div key={log.id} className="border-b border-kumo-line px-5 py-2.5 text-[11px] last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="ep-mono text-kumo-brand">{log.plugin_id}</span>
                    <span
                      className={
                        log.level === "error"
                          ? "text-kumo-danger"
                          : log.level === "warn"
                            ? "text-kumo-warning"
                            : "text-kumo-subtle"
                      }
                    >
                      {log.level}
                    </span>
                    <span className="ml-auto text-kumo-inactive">{formatDateTime(log.created_at)}</span>
                  </div>
                  <p className="mt-1 break-words text-kumo-default">{log.message}</p>
                </div>
              ))
            )}
          </div>
        </LayerCard>
      </div>
    </div>
  );
}
