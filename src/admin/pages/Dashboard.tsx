import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, LayerCard, SkeletonLine } from "@cloudflare/kumo";
import {
  ArrowClockwise,
  ArrowRight,
  Article,
  ChatCircleDots,
  CloudCheck,
  Database,
  Eye,
  FileText,
  Files,
  HardDrives,
  PaintBrush,
  Plus,
  PuzzlePiece,
  WarningCircle,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ErrorState } from "../components/TableState";
import { StatusBadge } from "../components/StatusBadge";
import { api, ApiError } from "../lib/api";
import { formatNumber, relativeTime } from "../lib/format";
import type { DashboardData } from "../lib/types";

function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
}) {
  return (
    <LayerCard className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium tracking-wide text-kumo-subtle">{label}</p>
          <p className="mt-2 text-[28px] leading-none font-semibold tracking-tight text-kumo-strong">{value}</p>
          <p className="mt-2 text-[11px] text-kumo-subtle">{hint}</p>
        </div>
        <span className="grid h-9 w-9 place-items-center rounded-lg bg-kumo-tint text-kumo-brand">{icon}</span>
      </div>
    </LayerCard>
  );
}

function StatusRow({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-kumo-line py-2 last:border-0">
      <span className="flex items-center gap-2 text-xs text-kumo-subtle">
        <span className={`h-1.5 w-1.5 rounded-full ${ok ? "bg-kumo-success" : "bg-kumo-warning"}`} />
        {label}
      </span>
      <span className="max-w-[60%] truncate text-right text-xs text-kumo-default">{detail}</span>
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData(await api<DashboardData>("/admin/dashboard"));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载控制台失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="控制台" description="站点运行概览与真实统计数据。" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <SkeletonLine key={index} className="h-28 w-full" />
          ))}
        </div>
        <SkeletonLine className="h-64 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="控制台" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  const stats = data!.stats;
  const system = data!.system;
  const maxViews = Math.max(1, ...data!.series.map((point) => point.views));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="控制台"
        description="所有统计来自 D1 与访问记录，不使用虚构数据。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Link to="/posts/new">
              <Button variant="primary" icon={<Plus size={15} />}>
                新建文章
              </Button>
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="文章"
          value={formatNumber(stats.posts)}
          hint={`${stats.published} 篇已发布 · ${stats.drafts} 篇草稿`}
          icon={<Article size={19} />}
        />
        <StatCard
          label="页面"
          value={formatNumber(stats.pages)}
          hint="独立页面"
          icon={<Files size={19} />}
        />
        <StatCard
          label="评论"
          value={formatNumber(stats.comments)}
          hint={`${stats.pendingComments} 条待审核`}
          icon={<ChatCircleDots size={19} />}
        />
        <StatCard
          label="今日访问"
          value={formatNumber(stats.todayViews)}
          hint={`累计 ${formatNumber(stats.views)} 次页面访问`}
          icon={<Eye size={19} />}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <LayerCard className="p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-kumo-strong">访问趋势</h2>
              <p className="text-xs text-kumo-subtle">最近 14 天页面访问次数</p>
            </div>
            <Badge variant="neutral">{formatNumber(stats.views)} 总计</Badge>
          </div>
          {data!.series.length ? (
            <div
              className="grid h-40 items-end gap-1.5"
              style={{ gridTemplateColumns: "repeat(14, minmax(0, 1fr))" }}
            >
              {data!.series.map((point) => (
                <div key={point.date} className="group flex flex-1 flex-col items-center justify-end gap-1">
                  <span className="text-[10px] text-kumo-subtle opacity-0 transition group-hover:opacity-100">
                    {point.views}
                  </span>
                  <div
                    className="w-full rounded-t bg-kumo-brand/80 transition group-hover:bg-kumo-brand"
                    style={{ height: `${Math.max(4, (point.views / maxViews) * 118)}px` }}
                    title={`${point.date}: ${point.views}`}
                  />
                  <span className="text-[9px] text-kumo-inactive">{point.date.slice(5)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid h-40 place-items-center text-xs text-kumo-subtle">
              访问数据会从前台第一个访问开始累计。
            </div>
          )}
        </LayerCard>

        <LayerCard className="p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-kumo-strong">系统状态</h2>
            <Link to="/system" className="text-xs text-kumo-link hover:underline">
              详情
            </Link>
          </div>
          <div>
            <StatusRow
              label="D1 数据库"
              ok={system.database.ok}
              detail={system.database.ok ? `${system.database.latencyMs} ms` : "连接失败"}
            />
            <StatusRow label="KV 缓存" ok={system.kv} detail={system.kv ? "已绑定" : "未绑定（降级）"} />
            <StatusRow label="R2 存储" ok={system.r2} detail={system.r2 ? "已绑定" : "未绑定"} />
            <StatusRow
              label="插件运行时"
              ok={system.pluginRuntime}
              detail="QuickJS Wasm 沙箱"
            />
            <StatusRow
              label="当前主题"
              ok
              detail={`${system.theme.name} ${system.theme.version}`}
            />
            <StatusRow
              label="数据库迁移"
              ok={system.migrations.pending === 0}
              detail={`${system.migrations.applied} 个已应用`}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-kumo-subtle">
            <span className="rounded bg-kumo-tint px-2 py-1">
              <PuzzlePiece size={11} className="mr-1 inline" />
              {stats.plugins.enabled}/{stats.plugins.total} 插件启用
            </span>
            <span className="rounded bg-kumo-tint px-2 py-1">
              <HardDrives size={11} className="mr-1 inline" />
              {formatNumber(stats.media)} 个媒体文件
            </span>
            <span className="rounded bg-kumo-tint px-2 py-1">v{system.version}</span>
          </div>
        </LayerCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <LayerCard className="p-0 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-kumo-line px-5 py-3">
            <h2 className="text-sm font-semibold text-kumo-strong">最近文章</h2>
            <Link to="/posts" className="flex items-center gap-1 text-xs text-kumo-link hover:underline">
              全部文章 <ArrowRight size={12} />
            </Link>
          </div>
          <div className="divide-y divide-kumo-line">
            {data!.recentPosts.length ? (
              data!.recentPosts.map((post) => (
                <Link
                  key={post.id}
                  to={`/posts/${post.id}`}
                  className="flex items-center gap-3 px-5 py-3 transition hover:bg-kumo-tint"
                >
                  <span className="grid h-8 w-8 flex-none place-items-center rounded bg-kumo-tint text-kumo-subtle">
                    <FileText size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-kumo-default">{post.title}</span>
                    <span className="block text-[11px] text-kumo-subtle">
                      {relativeTime(post.updated_at)} · {post.reading_time} 分钟阅读
                    </span>
                  </span>
                  <StatusBadge status={post.status} />
                </Link>
              ))
            ) : (
              <div className="px-5 py-10 text-center text-xs text-kumo-subtle">
                还没有文章。 <Link to="/posts/new" className="text-kumo-link">创建第一篇</Link>
              </div>
            )}
          </div>
        </LayerCard>

        <LayerCard className="p-0">
          <div className="flex items-center justify-between border-b border-kumo-line px-5 py-3">
            <h2 className="text-sm font-semibold text-kumo-strong">待审核评论</h2>
            <Link to="/comments" className="text-xs text-kumo-link hover:underline">
              管理
            </Link>
          </div>
          <div className="divide-y divide-kumo-line">
            {data!.pendingComments.length ? (
              data!.pendingComments.map((comment) => (
                <div key={comment.id} className="px-5 py-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="grid h-5 w-5 place-items-center rounded-full bg-kumo-brand text-[9px] font-bold text-white">
                      {comment.author_name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="font-medium text-kumo-default">{comment.author_name}</span>
                    <span className="text-kumo-subtle">{relativeTime(comment.created_at)}</span>
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-kumo-subtle">{comment.content}</p>
                  <p className="mt-1 truncate text-[11px] text-kumo-inactive">于《{comment.post_title}》</p>
                </div>
              ))
            ) : (
              <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-xs text-kumo-subtle">
                <CloudCheck size={22} className="text-kumo-success" />
                没有待审核评论
              </div>
            )}
          </div>
        </LayerCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <LayerCard className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-kumo-strong">
            <Database size={15} className="text-kumo-brand" /> 最近操作
          </h2>
          {data!.auditLogs.length ? (
            <ul className="flex flex-col gap-2.5">
              {data!.auditLogs.map((log) => (
                <li key={log.id} className="flex items-start justify-between gap-3 text-xs">
                  <span className="min-w-0">
                    <span className="ep-mono text-[11px] text-kumo-brand">{log.action}</span>
                    <span className="ml-2 text-kumo-default">{log.detail || log.target_type}</span>
                  </span>
                  <span className="flex-none text-kumo-inactive">{relativeTime(log.created_at)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-kumo-subtle">暂无操作记录。</p>
          )}
        </LayerCard>

        <LayerCard className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-kumo-strong">
            <PaintBrush size={15} className="text-kumo-brand" /> 快捷入口
          </h2>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: "新建页面", to: "/pages/new", icon: <Files size={15} /> },
              { label: "管理评论", to: "/comments", icon: <ChatCircleDots size={15} /> },
              { label: "切换主题", to: "/themes", icon: <PaintBrush size={15} /> },
              { label: "系统状态", to: "/system", icon: <WarningCircle size={15} /> },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="flex items-center gap-2 rounded-lg border border-kumo-line px-3 py-2.5 text-xs text-kumo-default transition hover:border-kumo-brand hover:text-kumo-brand"
              >
                {item.icon}
                {item.label}
              </Link>
            ))}
          </div>
          <div className="mt-4 rounded-lg bg-kumo-recessed p-3 text-[11px] leading-relaxed text-kumo-subtle">
            <HardDrives size={12} className="mr-1 inline" />
            已用媒体存储 {formatNumber(stats.mediaBytes / 1024)} KB。
            {!system.r2 && " 未绑定 R2，媒体上传不可用。"}
          </div>
        </LayerCard>
      </div>
    </div>
  );
}
