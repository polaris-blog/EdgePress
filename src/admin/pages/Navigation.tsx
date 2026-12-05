import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Input, LayerCard } from "@cloudflare/kumo";
import {
  ArrowClockwise,
  ArrowDown,
  ArrowUp,
  ListBullets,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { EmptyState, ErrorState, LoadingRows } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";

interface MenuItem {
  label: string;
  url: string;
}

const MAX_ITEMS = 12;
const LABEL_MAX = 40;

/** Mirrors the server rule in lib/menu.ts so the editor can flag it inline. */
function urlError(value: string): string | null {
  const url = value.trim();
  if (!url) return "请填写链接";
  if (/^https?:\/\/[^\s]+$/i.test(url)) return null;
  if (/^mailto:[^\s]+@[^\s]+$/i.test(url)) return null;
  if (url.startsWith("/") && !url.startsWith("//")) return null;
  return "站内路径以 / 开头，外部链接写完整 https://";
}

export default function NavigationPage() {
  const toast = useToast();
  const [items, setItems] = useState<MenuItem[]>([]);
  const [saved, setSaved] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api<{ items: MenuItem[] }>("/admin/navigation");
      setItems(result.items);
      setSaved(result.items);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载导航菜单失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = useMemo(
    () => JSON.stringify(items) !== JSON.stringify(saved),
    [items, saved],
  );

  const invalid = useMemo(
    () =>
      items.some(
        (item) => !item.label.trim() || item.label.trim().length > LABEL_MAX || urlError(item.url) !== null,
      ),
    [items],
  );

  function patch(index: number, next: Partial<MenuItem>) {
    setItems((current) => current.map((item, i) => (i === index ? { ...item, ...next } : item)));
  }

  function move(index: number, delta: number) {
    setItems((current) => {
      const target = index + delta;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function remove(index: number) {
    setItems((current) => current.filter((_, i) => i !== index));
  }

  function add() {
    setItems((current) =>
      current.length >= MAX_ITEMS ? current : [...current, { label: "", url: "/" }],
    );
  }

  async function save() {
    if (invalid) {
      toast("请先修正标题或链接格式", "error");
      return;
    }
    if (!items.length) {
      toast("至少保留一个菜单项", "error");
      return;
    }
    setSaving(true);
    try {
      const result = await api<{ items: MenuItem[] }>("/admin/navigation", {
        method: "PUT",
        body: { items: items.map((item) => ({ ...item, label: item.label.trim() })) },
      });
      setItems(result.items);
      setSaved(result.items);
      toast("导航菜单已保存，前台缓存已失效");
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="导航菜单"
        description="控制前台页头与页脚的导航链接。顺序即显示顺序，保存后立即生效。"
        actions={
          <>
            <Button
              variant="ghost"
              icon={<ArrowClockwise size={15} />}
              onClick={load}
              disabled={saving}
            >
              重新加载
            </Button>
            <Button
              variant="primary"
              loading={saving}
              onClick={save}
              disabled={!dirty || invalid || !items.length}
            >
              保存菜单
            </Button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-kumo-strong">
              <ListBullets size={16} className="text-kumo-brand" /> 菜单项
            </h2>
            <p className="mt-1 text-xs text-kumo-subtle">
              最多 {MAX_ITEMS} 项。站内路径以 <span className="ep-mono">/</span> 开头（例如
              <span className="ep-mono"> /archive</span>），外部链接写完整
              <span className="ep-mono"> https://…</span>。
            </p>
          </div>
          <Badge variant="neutral">
            {items.length} / {MAX_ITEMS}
          </Badge>
        </div>

        <div className="mt-4 flex flex-col gap-2">
          {loading ? (
            <LoadingRows />
          ) : items.length === 0 ? (
            <EmptyState
              icon={<ListBullets size={40} />}
              title="还没有菜单项"
              description="前台页头将只显示站点名称。添加至少一个链接。"
              action={
                <Button variant="primary" icon={<Plus size={15} />} onClick={add}>
                  添加菜单项
                </Button>
              }
            />
          ) : (
            items.map((item, index) => (
              <div
                key={index}
                className="grid items-start gap-2 rounded-lg border border-kumo-line p-3 sm:grid-cols-[auto_1fr_1fr_auto]"
              >
                <span className="ep-mono mt-2 hidden w-6 text-center text-xs text-kumo-subtle sm:block">
                  {index + 1}
                </span>
                <Input
                  aria-label={`第 ${index + 1} 项标题`}
                  placeholder="标题，例如 归档"
                  maxLength={LABEL_MAX}
                  value={item.label}
                  error={!item.label.trim() && dirty ? "请填写标题" : undefined}
                  onChange={(event) => patch(index, { label: event.target.value })}
                />
                <Input
                  aria-label={`第 ${index + 1} 项链接`}
                  placeholder="/archive 或 https://example.com"
                  value={item.url}
                  error={dirty && item.url.trim() ? urlError(item.url) ?? undefined : undefined}
                  onChange={(event) => patch(index, { url: event.target.value })}
                />
                <div className="flex items-center gap-1 sm:pt-0.5">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<ArrowUp size={14} />}
                    aria-label="上移"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<ArrowDown size={14} />}
                    aria-label="下移"
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Trash size={14} />}
                    aria-label="删除"
                    onClick={() => remove(index)}
                  />
                </div>
              </div>
            ))
          )}
        </div>

        {!loading && items.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              icon={<Plus size={15} />}
              onClick={add}
              disabled={items.length >= MAX_ITEMS}
            >
              添加菜单项
            </Button>
            {dirty && <span className="text-xs text-kumo-subtle">有未保存的修改</span>}
          </div>
        )}
      </LayerCard>

      <LayerCard className="p-5">
        <h2 className="text-sm font-semibold text-kumo-strong">前台预览</h2>
        <p className="mt-1 text-xs text-kumo-subtle">
          按当前编辑内容预览；实际样式取决于启用中的主题。
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-kumo-tint p-3">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-kumo-brand text-[13px] font-extrabold text-white">
            E
          </span>
          {items.length === 0 ? (
            <span className="text-xs text-kumo-subtle">（无导航项）</span>
          ) : (
            items.map((item, index) => (
              <span
                key={`preview-${index}`}
                className="rounded-md px-2 py-1 text-xs text-kumo-default hover:bg-kumo-elevated"
              >
                {item.label.trim() || "未命名"}
              </span>
            ))
          )}
        </div>
      </LayerCard>
    </div>
  );
}
