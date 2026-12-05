import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  Input,
  LayerCard,
  Loader,
  Select,
  Switch,
} from "@cloudflare/kumo";
import {
  ArrowClockwise,
  CheckCircle,
  DownloadSimple,
  PaintBrush,
  UploadSimple,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import type { ThemeInfo, ThemeSetting } from "../lib/types";

interface ThemesResponse {
  items: ThemeInfo[];
  canManage: boolean;
}

const MAX_THEME_ZIP = 5 * 1024 * 1024;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export default function ThemesPage() {
  const toast = useToast();
  const [items, setItems] = useState<ThemeInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [configTheme, setConfigTheme] = useState<ThemeInfo | null>(null);
  const [config, setConfig] = useState<Record<string, string | number | boolean>>({});
  const [savingConfig, setSavingConfig] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [packageFile, setPackageFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ThemeInfo | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api<ThemesResponse>("/admin/themes");
      setItems(data.items);
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "加载主题失败", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  async function activate(theme: ThemeInfo) {
    setBusy(theme.id);
    try {
      await api(`/admin/themes/${theme.id}/activate`, { method: "POST" });
      toast(`已启用 ${theme.name}`);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "启用失败", "error");
    } finally {
      setBusy("");
    }
  }

  function openConfig(theme: ThemeInfo) {
    setConfigTheme(theme);
    setConfig({ ...theme.defaults, ...theme.config });
  }

  async function saveConfig() {
    if (!configTheme) return;
    setSavingConfig(true);
    try {
      await api(`/admin/themes/${configTheme.id}/config`, { method: "PUT", body: { config } });
      toast("主题配置已保存");
      setConfigTheme(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSavingConfig(false);
    }
  }

  function closeInstall() {
    setInstallOpen(false);
    setPackageFile(null);
    setDragOver(false);
  }

  function pickFile(file: File | null | undefined) {
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      toast("请选择 .zip 主题包", "error");
      return;
    }
    if (file.size > MAX_THEME_ZIP) {
      toast("主题包超过 5MB 限制", "error");
      return;
    }
    setPackageFile(file);
  }

  async function install() {
    if (!packageFile) {
      toast("请选择 ZIP 主题包", "error");
      return;
    }
    const form = new FormData();
    form.append("file", packageFile);
    setInstalling(true);
    try {
      await api("/admin/themes/install", { method: "POST", form });
      toast("主题已安装（默认停用）");
      closeInstall();
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "安装失败", "error");
    } finally {
      setInstalling(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/themes/${deleteTarget.id}`, { method: "DELETE" });
      toast("主题已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  const active = useMemo(() => items.find((theme) => theme.status === "active"), [items]);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="主题"
        description="主题以 ZIP 包上传安装，切换后立即生效并自动清理缓存。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Button variant="secondary" icon={<DownloadSimple size={15} />} onClick={() => api("/admin/themes/seed", { method: "POST" }).then(load)}>
              重装内置主题
            </Button>
            <Button variant="primary" icon={<UploadSimple size={15} />} onClick={() => setInstallOpen(true)}>
              安装主题
            </Button>
          </>
        }
      />

      <div className="rounded-lg border border-kumo-line bg-kumo-tint px-4 py-3 text-xs leading-relaxed text-kumo-subtle">
        当前主题：<strong className="text-kumo-strong">{active?.name ?? "未知"}</strong>。主题模板与资源保存在 D1 中，
        切换与配置修改无需重新部署 Worker。自定义主题包为包含 <code className="ep-mono">theme.json</code>、
        <code className="ep-mono">templates/</code> 与 <code className="ep-mono">assets/</code> 的 ZIP 压缩包。
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-kumo-subtle">
          <Loader /> 加载主题…
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {items.map((theme) => (
            <LayerCard key={theme.id} className={`p-5 ${theme.status === "active" ? "ring-1 ring-kumo-brand" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <span className="grid h-10 w-10 flex-none place-items-center rounded-lg bg-kumo-tint text-kumo-brand">
                    <PaintBrush size={20} />
                  </span>
                  <div>
                    <h2 className="flex items-center gap-2 text-base font-semibold text-kumo-strong">
                      {theme.name}
                      {theme.status === "active" && (
                        <Badge variant="success" appearance="dot">
                          使用中
                        </Badge>
                      )}
                    </h2>
                    <p className="mt-0.5 text-[11px] text-kumo-subtle">
                      v{theme.version} · {theme.author || "未知作者"} · {theme.filesCount} 个文件
                    </p>
                  </div>
                </div>
              </div>
              <p className="mt-3 min-h-[40px] text-xs leading-relaxed text-kumo-subtle">{theme.description}</p>
              <div className="mt-3 flex flex-wrap gap-1">
                {theme.templateKeys.map((key) => (
                  <span key={key} className="rounded bg-kumo-recessed px-1.5 py-0.5 text-[10px] text-kumo-subtle">
                    {key}
                  </span>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-kumo-line pt-3">
                {theme.status !== "active" ? (
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<CheckCircle size={14} />}
                    loading={busy === theme.id}
                    onClick={() => activate(theme)}
                  >
                    启用主题
                  </Button>
                ) : (
                  <Badge variant="success">当前前台主题</Badge>
                )}
                <Button size="sm" variant="secondary" onClick={() => openConfig(theme)}>
                  配置
                </Button>
                {theme.status !== "active" && theme.id !== "default" && (
                  <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(theme)}>
                    删除
                  </Button>
                )}
                <span className="ml-auto text-[10px] text-kumo-inactive">
                  更新于 {new Date(theme.updated_at).toLocaleDateString("zh-CN")}
                </span>
              </div>
            </LayerCard>
          ))}
        </div>
      )}

      <Dialog.Root open={Boolean(configTheme)} onOpenChange={(open) => !open && setConfigTheme(null)}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            主题配置 · {configTheme?.name}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            配置保存在 D1，保存后前台立即使用新的颜色与选项。
          </Dialog.Description>
          <div className="mt-4 flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
            {configTheme &&
              Object.entries(configTheme.settings).map(([key, setting]) => (
                <ConfigField
                  key={key}
                  settingKey={key}
                  setting={setting}
                  value={config[key] ?? setting.default}
                  onChange={(value) => setConfig((current) => ({ ...current, [key]: value }))}
                />
              ))}
            {configTheme && Object.keys(configTheme.settings).length === 0 && (
              <p className="text-xs text-kumo-subtle">该主题没有可配置项。</p>
            )}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfigTheme(null)}>
              取消
            </Button>
            <Button variant="primary" loading={savingConfig} onClick={saveConfig}>
              保存配置
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <Dialog.Root open={installOpen} onOpenChange={(open) => (open ? setInstallOpen(true) : closeInstall())}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">安装主题包（ZIP）</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            上传包含 <code className="ep-mono">theme.json</code> 与模板、资源的 ZIP 压缩包。安装后默认停用，需手动启用。
          </Dialog.Description>
          <label
            htmlFor="theme-zip-input"
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              pickFile(event.dataTransfer.files?.[0]);
            }}
            className={`mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-10 text-center transition-colors ${
              dragOver ? "border-kumo-brand bg-kumo-tint" : "border-kumo-line bg-kumo-control hover:bg-kumo-tint"
            }`}
          >
            <UploadSimple size={22} className="text-kumo-brand" />
            <span className="text-sm text-kumo-default">点击选择或拖拽 ZIP 主题包到此处</span>
            <span className="text-[11px] text-kumo-subtle">
              根目录需包含 theme.json（也可打包单个主题目录）；仅支持文本文件，最大 5MB
            </span>
            <input
              id="theme-zip-input"
              type="file"
              accept=".zip,application/zip,application/x-zip-compressed"
              className="sr-only"
              onChange={(event) => {
                pickFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
          {packageFile && (
            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-kumo-line bg-kumo-recessed px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm text-kumo-default">{packageFile.name}</p>
                <p className="text-[11px] text-kumo-subtle">{formatSize(packageFile.size)}</p>
              </div>
              <Button size="sm" variant="ghost" onClick={() => setPackageFile(null)}>
                移除
              </Button>
            </div>
          )}
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={closeInstall}>
              取消
            </Button>
            <Button variant="primary" loading={installing} disabled={!packageFile} onClick={install}>
              校验并安装
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除主题"
        description={`确定删除主题“${deleteTarget?.name}”吗？删除后需要重新上传才能恢复。`}
        onConfirm={remove}
      />
    </div>
  );
}

function ConfigField({
  settingKey,
  setting,
  value,
  onChange,
}: {
  settingKey: string;
  setting: ThemeSetting;
  value: string | number | boolean;
  onChange: (value: string | number | boolean) => void;
}) {
  if (setting.type === "boolean") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-kumo-line px-3 py-2.5">
        <div>
          <p className="text-sm text-kumo-default">{setting.label ?? settingKey}</p>
          {setting.description && <p className="text-[11px] text-kumo-subtle">{setting.description}</p>}
        </div>
        <Switch checked={value === true} onClick={() => onChange(!(value === true))} aria-label={setting.label ?? settingKey} />
      </div>
    );
  }
  if (setting.type === "color") {
    return (
      <div className="flex items-end gap-3">
        <div>
          <p className="mb-1 text-xs text-kumo-default">{setting.label ?? settingKey}</p>
          <input
            type="color"
            value={String(value || "#f6821f")}
            onChange={(event) => onChange(event.target.value)}
            className="h-9 w-14 cursor-pointer rounded border border-kumo-line bg-kumo-control p-1"
            aria-label={`${setting.label ?? settingKey} 颜色选择器`}
          />
        </div>
        <Input
          label="Hex"
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          className="w-32 font-mono"
        />
      </div>
    );
  }
  if (setting.type === "select") {
    const map: Record<string, string> = {};
    for (const option of setting.options ?? []) map[option.value] = option.label;
    return (
      <Select
        label={setting.label ?? settingKey}
        value={String(value)}
        items={map}
        onValueChange={(next) => onChange(String(next))}
      />
    );
  }
  if (setting.type === "number") {
    return (
      <Input
        label={setting.label ?? settingKey}
        type="number"
        value={String(value)}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    );
  }
  return (
    <Input
      label={setting.label ?? settingKey}
      value={String(value)}
      onChange={(event) => onChange(event.target.value)}
      description={setting.description}
    />
  );
}
