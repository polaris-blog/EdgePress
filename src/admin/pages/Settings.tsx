import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  Badge,
  Banner,
  Button,
  Input,
  InputArea,
  LayerCard,
  Loader,
  Switch,
  Tabs,
} from "@cloudflare/kumo";
import {
  ArrowClockwise,
  CloudArrowDown,
  Database,
  HardDrives,
  Images,
  Lightning,
  PaintBrush,
  Plus,
  ShieldCheck,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader } from "../components/PageHeader";
import { ErrorState } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError, downloadBackup, downloadSqlBackup } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { SettingMeta, SiteSettings } from "../lib/types";

interface SettingsResponse {
  settings: SiteSettings;
  meta: SettingMeta[];
}

interface BackupReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  checksum: string;
  counts: {
    posts: number;
    pages: number;
    comments: number;
    categories: number;
    tags: number;
    settings: number;
    themes: number;
    plugins: number;
  };
}

interface SqlReport {
  statements: number;
  tables: Record<string, number>;
  warnings: string[];
}

const TABS = [
  { value: "general", label: "基础" },
  { value: "reading", label: "阅读与链接" },
  { value: "comments", label: "评论" },
  { value: "seo", label: "SEO" },
  { value: "cache", label: "缓存与备份" },
];

const GROUP_LABELS: Record<string, string> = {
  general: "站点信息",
  reading: "阅读与链接",
  comments: "评论策略",
  seo: "搜索引擎优化",
  cache: "缓存",
};

export default function SettingsPage() {
  const toast = useToast();
  const { capabilities, version } = useAuth();
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [jsonText, setJsonText] = useState<Record<string, string>>({});
  const [jsonErrors, setJsonErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState("general");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const [backupPayload, setBackupPayload] = useState<unknown>(null);
  const [backupReport, setBackupReport] = useState<BackupReport | null>(null);
  const [sqlPayload, setSqlPayload] = useState<string | null>(null);
  const [sqlReport, setSqlReport] = useState<SqlReport | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<SettingsResponse>("/admin/settings");
      setData(result);
      setValues({ ...result.settings });
      const texts: Record<string, string> = {};
      for (const meta of result.meta) {
        if (meta.type === "json") {
          texts[meta.key] = JSON.stringify(result.settings[meta.key] ?? [], null, 2);
        }
      }
      setJsonText(texts);
      setJsonErrors({});
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载设置失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const metaByGroup = useMemo(() => {
    const map = new Map<string, SettingMeta[]>();
    for (const meta of data?.meta ?? []) {
      const list = map.get(meta.group) ?? [];
      list.push(meta);
      map.set(meta.group, list);
    }
    return map;
  }, [data]);

  function setValue(key: string, value: unknown) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    if (!data) return;
    const patch: Record<string, unknown> = {};
    const errors: Record<string, string> = {};
    for (const meta of data.meta) {
      if (meta.type === "json") {
        try {
          const parsed = JSON.parse(jsonText[meta.key] || "[]");
          if (!Array.isArray(parsed)) throw new Error("必须是数组");
          for (const item of parsed) {
            if (!item || typeof item.label !== "string" || typeof item.url !== "string") {
              throw new Error("每项必须包含 label 与 url 字符串");
            }
          }
          patch[meta.key] = parsed;
        } catch (cause) {
          errors[meta.key] = cause instanceof Error ? cause.message : "JSON 无效";
        }
      } else {
        patch[meta.key] = values[meta.key];
      }
    }
    setJsonErrors(errors);
    if (Object.keys(errors).length) {
      toast("请先修正 JSON 字段", "error");
      setTab(data.meta.find((meta) => errors[meta.key])?.group ?? "general");
      return;
    }
    setSaving(true);
    try {
      const result = await api<{ settings: SiteSettings }>("/admin/settings", { method: "PUT", body: patch });
      setValues({ ...result.settings });
      toast("设置已保存，前台缓存已失效");
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  async function clearCache() {
    setClearing(true);
    try {
      const result = await api<{ cleared: number; kvBound: boolean }>("/admin/settings/cache/clear", {
        method: "POST",
      });
      toast(
        result.kvBound ? `已清理 ${result.cleared} 个缓存键` : "KV 未绑定，已刷新内容版本号",
        "success",
      );
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "清理失败", "error");
    } finally {
      setClearing(false);
    }
  }

  async function exportBackup() {
    try {
      await downloadBackup();
      toast("备份文件已开始下载");
    } catch {
      toast("导出失败", "error");
    }
  }

  async function exportSql() {
    try {
      await downloadSqlBackup();
      toast("SQL 备份已开始下载");
    } catch {
      toast("SQL 导出失败", "error");
    }
  }

  async function selectBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) {
      toast("备份文件超过 12MB 限制", "error");
      setBackupReport(null);
      setSqlReport(null);
      return;
    }
    setBackupPayload(null);
    setBackupReport(null);
    setSqlPayload(null);
    setSqlReport(null);
    const text = await file.text();
    const head = text.replace(/^\uFEFF/, "").trimStart();
    // The SQL export is plain text, so the picker accepts both formats and the
    // content decides which validator runs.
    if (!head.startsWith("{") && head.startsWith("-- EdgePress SQL backup")) {
      try {
        const report = await api<SqlReport>("/admin/settings/restore/sql/validate", {
          method: "POST",
          raw: text,
        });
        setSqlPayload(text);
        setSqlReport(report);
        toast(`SQL 备份可导入：${report.statements} 条语句`, "success");
      } catch (cause) {
        toast(cause instanceof ApiError ? cause.message : "SQL 备份校验失败", "error");
      }
      return;
    }
    try {
      const payload = JSON.parse(head) as unknown;
      const report = await api<BackupReport>("/admin/settings/restore/validate", {
        method: "POST",
        body: payload,
      });
      setBackupPayload(report.ok ? payload : null);
      setBackupReport(report);
      toast(report.ok ? "完整性校验通过" : report.errors[0] ?? "备份校验未通过", report.ok ? "success" : "error");
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "无法解析备份文件", "error");
    }
  }

  async function restoreSql() {
    if (!sqlPayload) return;
    setRestoring(true);
    try {
      const result = await api<{ applied: number }>("/admin/settings/restore/sql", {
        method: "POST",
        raw: sqlPayload,
      });
      toast(`SQL 恢复完成，共应用 ${result.applied} 条语句`);
      setSqlPayload(null);
      setSqlReport(null);
      setRestoreOpen(false);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "SQL 恢复失败", "error");
    } finally {
      setRestoring(false);
    }
  }

  async function restoreBackup() {
    if (!backupPayload || !backupReport?.ok) return;
    setRestoring(true);
    try {
      const result = await api<{ restored: boolean; report: BackupReport }>("/admin/settings/restore", {
        method: "POST",
        body: backupPayload,
      });
      setBackupReport(result.report);
      toast("备份恢复完成，前台缓存已失效");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "恢复失败", "error");
    } finally {
      setRestoring(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-kumo-subtle">
        <Loader /> 加载设置…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="设置" />
        <ErrorState message={error || "无数据"} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="设置"
        description="站点基础信息、阅读、评论、SEO 与缓存。保存后自动使前台缓存失效。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              重新加载
            </Button>
            <Button variant="primary" loading={saving} onClick={save}>
              保存设置
            </Button>
          </>
        }
      />

      <Tabs tabs={TABS} value={tab} onValueChange={setTab} variant="underline" />

      {tab !== "cache" && (
        <LayerCard className="p-5">
          <h2 className="text-sm font-semibold text-kumo-strong">{GROUP_LABELS[tab] ?? "设置"}</h2>
          <p className="mb-5 text-xs text-kumo-subtle">修改后点击右上角“保存设置”生效。</p>
          <div className="grid gap-5 lg:grid-cols-2">
            {(metaByGroup.get(tab) ?? []).map((meta) => (
              <SettingField
                key={meta.key}
                meta={meta}
                value={values[meta.key]}
                jsonText={jsonText[meta.key]}
                jsonError={jsonErrors[meta.key]}
                onValue={(value) => setValue(meta.key, value)}
                onJsonText={(text) => setJsonText((current) => ({ ...current, [meta.key]: text }))}
              />
            ))}
          </div>
          <div className="mt-6 flex justify-end border-t border-kumo-line pt-4">
            <Button variant="primary" loading={saving} onClick={save}>
              保存设置
            </Button>
          </div>
        </LayerCard>
      )}

      {tab === "cache" && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <LayerCard className="p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-kumo-strong">
                <Lightning size={16} className="text-kumo-brand" /> 缓存
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-kumo-subtle">
                前台 HTML 使用 Cache API，缓存键包含内容版本与主题版本。清理缓存会删除 KV 键并提升内容版本号，
                旧页面缓存会自动失效。
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <Badge variant={capabilities.kv ? "success" : "warning"}>
                  KV {capabilities.kv ? "已绑定" : "未绑定"}
                </Badge>
                <Badge variant="neutral">Cache API</Badge>
                <Badge variant="neutral">内容版本 {String(values.content_version ?? "—")}</Badge>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  icon={<Trash size={15} />}
                  loading={clearing}
                  onClick={clearCache}
                >
                  清理全部缓存
                </Button>
                <Button
                  variant="ghost"
                  icon={<PaintBrush size={15} />}
                  onClick={() => window.open("/theme.css", "_blank")}
                >
                  查看主题 CSS
                </Button>
              </div>
            </LayerCard>

            <LayerCard className="p-5">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-kumo-strong">
                <CloudArrowDown size={16} className="text-kumo-brand" /> 备份与导出
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-kumo-subtle">
                导出 JSON 或 SQL 备份，包含设置、文章、页面、分类、标签、评论、主题与插件元数据。不包含用户密码、Session、Secrets 与 R2 媒体文件。
                JSON 恢复会校验 SHA-256；SQL 只接受这里导出的文件，导入前会校验语句白名单。
              </p>
              <div className="mt-3 flex flex-col gap-2 text-[11px] text-kumo-subtle">
                <span className="flex items-center gap-1.5">
                  <Database size={12} /> D1 数据：JSON 恢复或 SQL 控制台导入
                </span>
                <span className="flex items-center gap-1.5">
                  <ShieldCheck size={12} /> 恢复前校验 SHA-256 完整性与数据结构
                </span>
                <span className="flex items-center gap-1.5">
                  <HardDrives size={12} /> R2 媒体：需要单独在 Dashboard 备份
                </span>
                <span className="flex items-center gap-1.5">
                  <Images size={12} /> 未绑定 R2 时，媒体文件无法持久化备份
                </span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" icon={<CloudArrowDown size={15} />} onClick={exportBackup}>
                  下载 JSON 备份
                </Button>
                <Button variant="secondary" icon={<CloudArrowDown size={15} />} onClick={exportSql}>
                  下载 SQL 备份
                </Button>
                <Button
                  variant="ghost"
                  icon={<UploadSimple size={15} />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  选择备份并校验
                </Button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json,.sql,text/plain"
                  className="hidden"
                  onChange={selectBackup}
                />
              </div>
              {backupReport && (
                <div className="mt-4 rounded-lg border border-kumo-line bg-kumo-tint p-3 text-[11px] leading-relaxed">
                  <div className={`flex items-center gap-1.5 font-medium ${backupReport.ok ? "text-kumo-success" : "text-kumo-danger"}`}>
                    <ShieldCheck size={13} />
                    {backupReport.ok ? "完整性校验通过" : "完整性校验未通过"}
                  </div>
                  <p className="ep-mono mt-1 text-kumo-subtle">SHA-256 {backupReport.checksum.slice(0, 24)}…</p>
                  <p className="mt-1 text-kumo-subtle">
                    文章 {backupReport.counts.posts} · 页面 {backupReport.counts.pages} · 评论 {backupReport.counts.comments} ·
                    分类 {backupReport.counts.categories} · 标签 {backupReport.counts.tags}
                  </p>
                  {backupReport.errors.slice(0, 3).map((message) => (
                    <p key={message} className="mt-1 text-kumo-danger">错误：{message}</p>
                  ))}
                  {backupReport.warnings.slice(0, 2).map((message) => (
                    <p key={message} className="mt-1 text-kumo-subtle">提示：{message}</p>
                  ))}
                  {backupReport.ok && (
                    <Button className="mt-3" variant="primary" onClick={() => setRestoreOpen(true)}>
                      校验通过，开始恢复
                    </Button>
                  )}
                </div>
              )}
              {sqlReport && (
                <div className="mt-4 rounded-lg border border-kumo-line bg-kumo-tint p-3 text-[11px] leading-relaxed">
                  <div className="flex items-center gap-1.5 font-medium text-kumo-success">
                    <ShieldCheck size={13} />
                    SQL 备份可导入：{sqlReport.statements} 条语句
                  </div>
                  <p className="mt-1 flex flex-wrap gap-1 text-kumo-subtle">
                    {Object.entries(sqlReport.tables).map(([table, count]) => (
                      <span key={table} className="ep-mono rounded bg-kumo-recessed px-1.5 py-0.5">
                        {table} × {count}
                      </span>
                    ))}
                  </p>
                  {sqlReport.warnings.map((message) => (
                    <p key={message} className="mt-1 text-kumo-subtle">
                      提示：{message}
                    </p>
                  ))}
                  <Button className="mt-3" variant="primary" onClick={() => setRestoreOpen(true)}>
                    开始导入 SQL
                  </Button>
                </div>
              )}
            </LayerCard>
          </div>

          <Banner
            variant="secondary"
            title="Cloudflare 绑定状态"
            description={
              <span className="flex flex-wrap gap-2 text-xs">
                <Badge variant={capabilities.kv ? "success" : "neutral"}>KV {capabilities.kv ? "已绑定" : "未绑定"}</Badge>
                <Badge variant={capabilities.r2 ? "success" : "neutral"}>R2 {capabilities.r2 ? "已绑定" : "未绑定"}</Badge>
                <Badge variant="success">QuickJS 插件内置</Badge>
                <span className="text-kumo-subtle">资源绑定在 Cloudflare Dashboard 中管理；EdgePress v{version}</span>
              </span>
            }
          />
        </div>
      )}

      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        title={sqlReport ? "导入 SQL 备份" : "恢复备份"}
        confirmLabel={sqlReport ? "开始导入" : "开始恢复"}
        loading={restoring}
        description={
          sqlReport ? (
            <span>
              将以 {sqlReport.statements} 条幂等语句写入设置、文章、分类、标签、评论与插件配置。不会恢复用户密码、
              Session 与 R2 媒体；中途失败可修正后重新导入。操作前请先下载最新备份。
            </span>
          ) : (
            <span>
              将按备份中的 {backupReport?.counts.posts ?? 0} 篇文章、{backupReport?.counts.pages ?? 0} 个页面与
              {backupReport?.counts.comments ?? 0} 条评论覆盖或新增同 slug 内容。不会恢复用户密码、Session、R2 媒体、
              主题包与插件包。操作前请先确认已下载最新备份。
            </span>
          )
        }
        onConfirm={sqlReport ? restoreSql : restoreBackup}
      />
    </div>
  );
}

const MAX_HERO_IMAGES = 5;

async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.set("file", file);
  form.set("alt", file.name);
  const result = await api<{ url: string }>("/admin/media/upload", { method: "POST", form });
  return result.url;
}

/** Upload button shared by the icon/banner fields; errors surface as toasts. */
function UploadButton({ label, onUploaded }: { label: string; onUploaded: (url: string) => void }) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => inputRef.current?.click()}>
        {label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            onUploaded(await uploadImage(file));
          } catch (cause) {
            toast(cause instanceof ApiError ? cause.message : "上传失败", "error");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

function ImageSettingField({
  meta,
  value,
  onValue,
}: {
  meta: SettingMeta;
  value: unknown;
  onValue: (value: unknown) => void;
}) {
  const url = String(value ?? "");
  return (
    <div className="rounded-lg border border-kumo-line px-4 py-3 lg:col-span-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-default">{meta.label}</p>
          {meta.hint && <p className="mt-0.5 text-[11px] leading-relaxed text-kumo-subtle">{meta.hint}</p>}
        </div>
        <UploadButton label="上传图片" onUploaded={onValue} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className="grid h-12 w-12 flex-none place-items-center overflow-hidden rounded-lg border border-kumo-line bg-kumo-tint">
          {url ? (
            <img src={url} alt="" className="h-full w-full object-contain" />
          ) : (
            <Images size={18} className="text-kumo-subtle" />
          )}
        </span>
        <Input
          aria-label={meta.label}
          value={url}
          placeholder="/media/… 或 https://…"
          onChange={(event) => onValue(event.target.value)}
          className="min-w-0 flex-1"
        />
      </div>
    </div>
  );
}

function ImageListSettingField({
  meta,
  value,
  onValue,
}: {
  meta: SettingMeta;
  value: unknown;
  onValue: (value: unknown) => void;
}) {
  const list = (Array.isArray(value) ? value : []).map((item) => String(item ?? ""));
  const update = (next: string[]) => onValue(next.slice(0, MAX_HERO_IMAGES));
  return (
    <div className="rounded-lg border border-kumo-line px-4 py-3 lg:col-span-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-default">{meta.label}</p>
          {meta.hint && <p className="mt-0.5 text-[11px] leading-relaxed text-kumo-subtle">{meta.hint}</p>}
        </div>
        <Badge variant="neutral">
          {list.filter(Boolean).length} / {MAX_HERO_IMAGES}
        </Badge>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {list.map((url, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <span className="grid h-10 w-16 flex-none place-items-center overflow-hidden rounded border border-kumo-line bg-kumo-tint">
              {url ? (
                <img src={url} alt="" className="h-full w-full object-cover" />
              ) : (
                <Images size={16} className="text-kumo-subtle" />
              )}
            </span>
            <Input
              aria-label={`第 ${index + 1} 张横幅图片`}
              value={url}
              placeholder="/media/… 或 https://…"
              onChange={(event) =>
                update(list.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))
              }
              className="min-w-0 flex-1"
            />
            <UploadButton
              label="替换"
              onUploaded={(next) =>
                update(list.map((item, itemIndex) => (itemIndex === index ? next : item)))
              }
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash size={14} />}
              aria-label={`移除第 ${index + 1} 张横幅图片`}
              onClick={() => update(list.filter((_, itemIndex) => itemIndex !== index))}
            />
          </div>
        ))}
        {list.length < MAX_HERO_IMAGES && (
          <div>
            <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => update([...list, ""])}>
              添加图片
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function SettingField({
  meta,
  value,
  jsonText,
  jsonError,
  onValue,
  onJsonText,
}: {
  meta: SettingMeta;
  value: unknown;
  jsonText?: string;
  jsonError?: string;
  onValue: (value: unknown) => void;
  onJsonText: (value: string) => void;
}) {
  if (meta.type === "image") {
    return <ImageSettingField meta={meta} value={value} onValue={onValue} />;
  }
  if (meta.type === "images") {
    return <ImageListSettingField meta={meta} value={value} onValue={onValue} />;
  }
  if (meta.type === "boolean") {
    return (
      <div className="flex items-center justify-between gap-4 rounded-lg border border-kumo-line px-4 py-3 lg:col-span-2">
        <div>
          <p className="text-sm font-medium text-kumo-default">{meta.label}</p>
          {meta.hint && <p className="mt-0.5 text-[11px] text-kumo-subtle">{meta.hint}</p>}
        </div>
        <Switch checked={value === true} onClick={() => onValue(!(value === true))} aria-label={meta.label} />
      </div>
    );
  }
  if (meta.type === "json") {
    return (
      <div className="lg:col-span-2">
        <InputArea
          label={meta.label}
          description={meta.hint}
          value={jsonText ?? ""}
          onChange={(event) => onJsonText(event.target.value)}
          minRows={6}
          className="font-mono text-xs"
          error={jsonError}
        />
      </div>
    );
  }
  if (meta.type === "textarea") {
    return (
      <div className="lg:col-span-2">
        <InputArea
          label={meta.label}
          description={meta.hint}
          value={String(value ?? "")}
          onChange={(event) => onValue(event.target.value)}
          minRows={3}
        />
      </div>
    );
  }
  return (
    <Input
      label={meta.label}
      description={meta.hint}
      type={meta.type === "number" ? "number" : "text"}
      value={String(value ?? "")}
      onChange={(event) => onValue(meta.type === "number" ? Number(event.target.value) : event.target.value)}
    />
  );
}
