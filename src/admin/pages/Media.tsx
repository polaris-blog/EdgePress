import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Banner, Button, Input, LayerCard, Loader } from "@cloudflare/kumo";
import {
  ArrowClockwise,
  Copy,
  FilePdf,
  HardDrives,
  Image as ImageIcon,
  MagnifyingGlass,
  Trash,
  UploadSimple,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { PaginationBar } from "../components/PaginationBar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatBytes, formatDateTime } from "../lib/format";
import type { MediaItem, Paginated } from "../lib/types";

interface MediaResponse extends Paginated<MediaItem> {
  storageBound: boolean;
  stats: { total: number; bytes: number };
}

export default function MediaPage() {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<MediaResponse | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<MediaItem | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), perPage: "24", q: query });
      setData(await api<MediaResponse>(`/admin/media?${params.toString()}`));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载媒体库失败。");
    } finally {
      setLoading(false);
    }
  }, [page, query]);

  useEffect(() => {
    void load();
  }, [load]);

  // A narrower search can leave the reader on a page that no longer exists.
  useEffect(() => {
    setPage(1);
  }, [query]);

  async function upload(file: File | null) {
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("alt", file.name);
      await api("/admin/media/upload", { method: "POST", form });
      toast("文件已上传");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "上传失败", "error");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/media/${deleteTarget.id}`, { method: "DELETE" });
      toast("文件已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  const items = data?.items ?? [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="媒体"
        description="图片与附件存储在 R2。未绑定时不会伪造上传成功。"
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Button
              variant="primary"
              icon={<UploadSimple size={15} />}
              loading={uploading}
              disabled={!data?.storageBound}
              onClick={() => inputRef.current?.click()}
            >
              上传文件
            </Button>
            <input
              ref={inputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif,application/pdf"
              className="hidden"
              onChange={(event) => upload(event.target.files?.[0] ?? null)}
            />
          </>
        }
      />

      {data && !data.storageBound && (
        <Banner
          variant="alert"
          icon={<HardDrives size={20} />}
          title="R2 存储尚未绑定"
          description={
            <span>
              在 Cloudflare Dashboard 中进入 Worker 的 Settings → Bindings，添加 R2 Bucket Binding：
              <code className="ep-mono mx-1 rounded bg-kumo-tint px-1">STORAGE</code>
              指向你的媒体 Bucket。绑定后无需修改代码，刷新本页即可上传。
            </span>
          }
        />
      )}

      {data && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <MagnifyingGlass size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-kumo-subtle" />
            <Input
              aria-label="搜索媒体"
              placeholder="搜索文件名…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full pl-9"
            />
          </div>
          <Badge variant="neutral">{data.stats.total} 个文件</Badge>
          <Badge variant="neutral">{formatBytes(data.stats.bytes)}</Badge>
        </div>
      )}

      {error && <ErrorState message={error} onRetry={load} />}

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-kumo-subtle">
          <Loader /> 加载媒体库…
        </div>
      ) : items.length === 0 ? (
        <LayerCard className="p-4">
          <EmptyState
            icon={<ImageIcon size={40} />}
            title="媒体库为空"
            description={data?.storageBound ? "上传图片后可在文章中引用。" : "绑定 R2 后即可上传图片与附件。"}
            action={
              data?.storageBound ? (
                <Button variant="primary" icon={<UploadSimple size={15} />} onClick={() => inputRef.current?.click()}>
                  上传文件
                </Button>
              ) : undefined
            }
          />
        </LayerCard>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((item) => (
            <LayerCard key={item.id} className="group overflow-hidden p-0">
              <div className="relative aspect-[4/3] bg-kumo-recessed">
                {item.mime_type.startsWith("image/") ? (
                  <img
                    src={item.url}
                    alt={item.alt || item.filename}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="grid h-full place-items-center text-kumo-subtle">
                    <FilePdf size={38} />
                  </div>
                )}
              </div>
              <div className="p-3">
                <p className="truncate text-xs font-medium text-kumo-strong" title={item.filename}>
                  {item.filename}
                </p>
                <p className="mt-0.5 text-[10px] text-kumo-subtle">
                  {formatBytes(item.size)} · {item.mime_type} · {formatDateTime(item.created_at)}
                </p>
                <div className="mt-2 flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Copy size={13} />}
                    onClick={() => {
                      void navigator.clipboard.writeText(item.url);
                      toast("已复制 URL");
                    }}
                  >
                    复制
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    icon={<Trash size={13} />}
                    onClick={() => setDeleteTarget(item)}
                  >
                    删除
                  </Button>
                </div>
              </div>
            </LayerCard>
          ))}
        </div>
      )}

      {data && data.total > data.perPage && (
        <LayerCard className="p-0">
          <PaginationBar page={page} perPage={data.perPage} total={data.total} onPage={setPage} />
        </LayerCard>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除媒体文件"
        description={`将同时从 R2 删除“${deleteTarget?.filename}”。已被文章引用的链接会失效。`}
        onConfirm={remove}
      />
    </div>
  );
}
