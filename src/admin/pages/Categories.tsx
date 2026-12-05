import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Dialog, Input, InputArea, LayerCard, Table } from "@cloudflare/kumo";
import { FolderOpen, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, LoadingRows } from "../components/TableState";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import type { Category } from "../lib/types";

export default function CategoriesPage() {
  const toast = useToast();
  const [items, setItems] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [form, setForm] = useState({ name: "", slug: "", description: "" });
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Category | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setItems(await api<Category[]>("/admin/categories"));
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载分类失败。");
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

  function openEdit(category: Category) {
    setEditing(category);
    setForm({ name: category.name, slug: category.slug, description: category.description });
    setDialogOpen(true);
  }

  async function submit() {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await api(`/admin/categories/${editing.id}`, { method: "PUT", body: form });
        toast("分类已更新");
      } else {
        await api("/admin/categories", { body: form });
        toast("分类已创建");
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
      await api(`/admin/categories/${deleteTarget.id}`, { method: "DELETE" });
      toast("分类已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="分类"
        description="组织文章结构，分类页面会出现在前台与 Sitemap 中。"
        actions={
          <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>
            新建分类
          </Button>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="overflow-hidden p-0">
        {loading ? (
          <LoadingRows />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<FolderOpen size={40} />}
            title="还没有分类"
            description="创建分类有助于读者按主题浏览文章。"
            action={
              <Button variant="primary" icon={<Plus size={15} />} onClick={openCreate}>
                新建分类
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>名称</Table.Head>
                  <Table.Head>Slug</Table.Head>
                  <Table.Head>描述</Table.Head>
                  <Table.Head>文章数</Table.Head>
                  <Table.Head>操作</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((category) => (
                  <Table.Row key={category.id}>
                    <Table.Cell>
                      <span className="text-sm font-medium text-kumo-strong">{category.name}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <span className="ep-mono text-xs text-kumo-subtle">/{category.slug}</span>
                    </Table.Cell>
                    <Table.Cell className="max-w-[380px]">
                      <span className="line-clamp-1 text-xs text-kumo-subtle">{category.description || "—"}</span>
                    </Table.Cell>
                    <Table.Cell>
                      <Badge variant="neutral">{category.post_count ?? 0}</Badge>
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center gap-1">
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<PencilSimple size={14} />}
                          onClick={() => openEdit(category)}
                        >
                          编辑
                        </Button>
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<Trash size={14} />}
                          onClick={() => setDeleteTarget(category)}
                        >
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
            {editing ? "编辑分类" : "新建分类"}
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            Slug 用于 URL，留空会根据名称自动生成。
          </Dialog.Description>
          <div className="mt-4 flex flex-col gap-3">
            <Input
              label="名称"
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="工程实践"
            />
            <Input
              label="Slug"
              value={form.slug}
              onChange={(event) => setForm({ ...form, slug: event.target.value })}
              placeholder="engineering"
            />
            <InputArea
              label="描述"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              minRows={2}
              placeholder="这个分类关注什么？"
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
        title="删除分类"
        description={`确定删除分类“${deleteTarget?.name}”吗？该分类下的文章会变为未分类，文章本身不会被删除。`}
        onConfirm={remove}
      />
    </div>
  );
}
