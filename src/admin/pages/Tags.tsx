import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Dialog, Input, InputArea, LayerCard, Table } from "@cloudflare/kumo";
import { PencilSimple, Plus, Tag as TagIcon, Trash } from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, LoadingRows } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import type { Tag } from "../lib/types";

export default function TagsPage() {
  const toast = useToast();
  const [items, setItems] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Tag | null>(null);
  const [form, setForm] = useState({ name: "", slug: "", description: "" });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Tag | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems(await api<Tag[]>("/admin/tags"));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载标签失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setForm({ name: "", slug: "", description: "" });
    setDialogOpen(true);
  }

  function openEdit(tag: Tag) {
    setEditing(tag);
    setForm({ name: tag.name, slug: tag.slug, description: tag.description });
    setDialogOpen(true);
  }

  async function submit() {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await api(`/admin/tags/${editing.id}`, { method: "PUT", body: form });
        toast("标签已更新");
      } else {
        await api("/admin/tags", { body: form });
        toast("标签已创建");
      }
      setDialogOpen(false);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/tags/${deleteTarget.id}`, { method: "DELETE" });
      toast("标签已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="标签"
        description="标签是跨分类的关键词索引，会显示在文章底部与标签页。"
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>
            新建标签
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="overflow-hidden p-0">
        {loading ? (
          <LoadingRows />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<TagIcon size={40} />}
            title="还没有标签"
            description="在编辑文章时添加标签，或在这里手动创建。"
            action={
              <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>
                新建标签
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>标签</Table.Head>
                  <Table.Head>Slug</Table.Head>
                  <Table.Head>描述</Table.Head>
                  <Table.Head>已发布文章</Table.Head>
                  <Table.Head>操作</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((tag) => (
                  <Table.Row key={tag.id}>
                    <Table.Cell>
                      <span className="text-sm font-medium text-kumo-strong"># {tag.name}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="ep-mono text-xs text-kumo-subtle">/{tag.slug}</span>
                    </Table.Cell>
                    <Table.Cell className="max-w-[360px]">
                      <span className="line-clamp-1 text-xs text-kumo-subtle">{tag.description || "—"}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge variant="neutral">{tag.post_count ?? 0}</Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center gap-1">
                        <Button size="xs" variant="ghost" icon={<PencilSimple size={14} />} onClick={() => openEdit(tag)}>
                          编辑
                        </Button>
                        <Button size="xs" variant="ghost" icon={<Trash size={14} />} onClick={() => setDeleteTarget(tag)}>
                          删除
                        </Button>
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}
      </LayerCard>

      <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
        <Dialog size="base" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">
            {editing ? "编辑标签" : "新建标签"}
          </Dialog.Title>
          <div className="mt-4 flex flex-col gap-3">
            <Input
              label="名称"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="Cloudflare"
            />
            <Input
              label="Slug"
              value={form.slug}
              onChange={(event) => setForm({ ...form, slug: event.target.value })}
              placeholder="cloudflare"
            />
            <InputArea
              label="描述"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              minRows={2}
            />
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button variant="primary" loading={saving} onClick={submit}>
              {editing ? "保存" : "创建"}
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除标签"
        description={`确定删除标签“${deleteTarget?.name}”吗？文章不会删除，只会移除该标签关联。`}
        onConfirm={remove}
      />
    </div>
  );
}
