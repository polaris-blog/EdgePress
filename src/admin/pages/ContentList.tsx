import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Button,
  DropdownMenu,
  Input,
  LayerCard,
  Select,
  Table,
} from "@cloudflare/kumo";
import {
  ArrowClockwise,
  DotsThreeVertical,
  Eye,
  FileText,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import { PageHeader } from "../components/PageHeader";
import { PaginationBar } from "../components/PaginationBar";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState, ErrorState, LoadingRows } from "../components/TableState";
import { StatusBadge } from "../components/StatusBadge";
import { useToast } from "../components/useToast";
import { api, ApiError } from "../lib/api";
import { formatDateTime } from "../lib/format";
import type { Category, Paginated, Post } from "../lib/types";

const STATUS_ITEMS: Record<string, string> = {
  all: "全部状态",
  published: "已发布",
  draft: "草稿",
  scheduled: "定时发布",
  trash: "回收站",
};

export function ContentListPage({ type }: { type: "post" | "page" }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [items, setItems] = useState<Post[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [perPage] = useState(20);
  const [status, setStatus] = useState("all");
  const [categoryId, setCategoryId] = useState("0");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<Post | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        type,
        page: String(page),
        perPage: String(perPage),
        status,
        q: query,
      });
      if (categoryId !== "0") params.set("categoryId", categoryId);
      const result = await api<Paginated<Post>>(`/admin/posts?${params.toString()}`);
      setItems(result.items);
      setTotal(result.total);
      setSelected(new Set());
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载内容列表失败。");
    } finally {
      setLoading(false);
    }
  }, [type, page, perPage, status, query, categoryId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [status, categoryId, query]);

  useEffect(() => {
    api<Category[]>("/admin/categories")
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  const categoryItems = useMemo(() => {
    const map: Record<string, string> = { "0": "全部分类" };
    for (const category of categories) map[String(category.id)] = category.name;
    return map;
  }, [categories]);

  const categoryMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const category of categories) map.set(category.id, category.name);
    return map;
  }, [categories]);

  const allChecked = items.length > 0 && items.every((item) => selected.has(item.id));
  const someChecked = items.some((item) => selected.has(item.id));

  async function changeStatus(post: Post, next: "published" | "draft" | "trash") {
    try {
      const full = await api<Post>(`/admin/posts/${post.id}`);
      await api(`/admin/posts/${post.id}`, {
        method: "PUT",
        body: {
          ...full,
          type: full.type,
          tags: full.tags.map((tag) => tag.name),
          category_id: full.category_id,
          status: next,
        },
      });
      toast(next === "published" ? "文章已发布" : next === "trash" ? "已移入回收站" : "已转为草稿");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "操作失败", "error");
    }
  }

  async function runBulk(action: "publish" | "draft" | "trash" | "delete") {
    if (!selected.size) return;
    if (action === "delete" && !confirm(`确定永久删除选中的 ${selected.size} 项内容吗？`)) return;
    try {
      await api("/admin/posts/bulk", { body: { ids: [...selected], action } });
      toast(`已处理 ${selected.size} 项`);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "批量操作失败", "error");
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/posts/${deleteTarget.id}`, { method: "DELETE" });
      toast("内容已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  const base = type === "page" ? "/pages" : "/posts";
  // Drafts/scheduled posts are not public yet, so route them through the
  // authenticated preview instead of returning a 404.
  const previewUrl = (post: Post) =>
    post.status === "published" && post.url
      ? post.url
      : `/admin/preview/${post.id}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={type === "page" ? "页面" : "文章"}
        description={
          type === "page"
            ? "管理关于、联系等独立页面，支持自定义 URL 与 SEO。"
            : "撰写、发布与管理全部文章。支持草稿、定时发布和批量操作。"
        }
        actions={
          <>
            <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
              刷新
            </Button>
            <Link to={`${base}/new`}>
              <Button variant="primary" icon={<Plus size={15} />}>
                {type === "page" ? "新建页面" : "新建文章"}
              </Button>
            </Link>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <MagnifyingGlass size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-kumo-subtle" />
          <Input
            aria-label="搜索标题"
            placeholder={type === "page" ? "搜索页面标题…" : "搜索文章标题…"}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full pl-9"
          />
        </div>
        <Select
          aria-label="状态筛选"
          value={status}
          onValueChange={(value) => setStatus(String(value ?? "all"))}
          items={STATUS_ITEMS}
          className="w-[150px]"
        />
        {type === "post" && (
          <Select
            aria-label="分类筛选"
            value={categoryId}
            onValueChange={(value) => setCategoryId(String(value ?? "0"))}
            items={categoryItems}
            className="w-[170px]"
          />
        )}
      </div>

      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-kumo-line bg-kumo-tint px-3 py-2 text-xs">
          <span className="mr-2 font-medium text-kumo-default">已选择 {selected.size} 项</span>
          <Button size="xs" variant="secondary" onClick={() => runBulk("publish")}>
            发布
          </Button>
          <Button size="xs" variant="secondary" onClick={() => runBulk("draft")}>
            转为草稿
          </Button>
          <Button size="xs" variant="secondary" onClick={() => runBulk("trash")}>
            移入回收站
          </Button>
          <Button size="xs" variant="secondary-destructive" onClick={() => runBulk("delete")}>
            删除
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
            取消选择
          </Button>
        </div>
      )}

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="overflow-hidden p-0">
        {loading ? (
          <LoadingRows rows={6} />
        ) : items.length === 0 ? (
          <EmptyState
            title={type === "page" ? "还没有页面" : "还没有文章"}
            description={type === "page" ? "创建关于页、联系页等独立页面。" : "发布第一篇内容，开始你的边缘博客。"}
            action={
              <Link to={`${base}/new`}>
                <Button variant="primary" icon={<Plus size={15} />}>
                  {type === "page" ? "新建页面" : "新建文章"}
                </Button>
              </Link>
            }
            icon={<FileText size={40} />}
          />
        ) : (
          <>
            <p className="border-b border-kumo-line px-4 py-2 text-[10px] text-kumo-subtle md:hidden">
              左右滑动可查看完整表格
            </p>
            <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.CheckHead
                    checked={allChecked}
                    indeterminate={!allChecked && someChecked}
                    onCheckedChange={(checked: boolean) =>
                      setSelected(checked ? new Set(items.map((item) => item.id)) : new Set())
                    }
                    aria-label="全选"
                  />
                  <Table.Head>标题</Table.Head>
                  <Table.Head>状态</Table.Head>
                  <Table.Head className="hidden lg:table-cell">分类</Table.Head>
                  <Table.Head className="hidden 2xl:table-cell">作者</Table.Head>
                  <Table.Head className="hidden 2xl:table-cell">更新</Table.Head>
                  <Table.Head className="w-[140px]">操作</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((post) => (
                  <Table.Row key={post.id}>
                    <Table.CheckCell
                      checked={selected.has(post.id)}
                      onCheckedChange={() => {
                        const next = new Set(selected);
                        if (next.has(post.id)) next.delete(post.id);
                        else next.add(post.id);
                        setSelected(next);
                      }}
                      aria-label={`选择 ${post.title}`}
                    />
                    <Table.Cell>
                      <Link to={`${base}/${post.id}`} className="group block min-w-0">
                        <span className="block max-w-[320px] truncate text-sm font-medium text-kumo-strong group-hover:text-kumo-brand">
                          {post.title}
                        </span>
                        <span className="ep-mono block max-w-[320px] truncate text-[11px] text-kumo-subtle">
                          /{post.type === "page" ? "" : "post/"}
                          {post.slug} · {post.views} 次阅读
                        </span>
                      </Link>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge status={post.status} />
                    </Table.Cell>
                    <Table.Cell className="hidden text-xs text-kumo-subtle lg:table-cell">
                      {post.category_name ?? categoryMap.get(post.category_id ?? -1) ?? "—"}
                    </Table.Cell>
                    <Table.Cell className="hidden text-xs text-kumo-subtle 2xl:table-cell">
                      {post.author_name ?? "—"}
                    </Table.Cell>
                    <Table.Cell className="hidden text-xs text-kumo-subtle 2xl:table-cell">
                      {formatDateTime(post.updated_at)}
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex items-center gap-1 whitespace-nowrap">
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<PencilSimple size={14} />}
                          onClick={() => navigate(`${base}/${post.id}`)}
                        >
                          编辑
                        </Button>
                        <DropdownMenu>
                          <DropdownMenu.Trigger
                            render={
                              <Button
                                size="xs"
                                variant="ghost"
                                shape="square"
                                icon={<DotsThreeVertical size={16} />}
                                aria-label="更多操作"
                              />
                            }
                          />
                          <DropdownMenu.Content>
                            {(post.status === "published" || post.status === "scheduled") && (
                              <DropdownMenu.Item
                                icon={<Eye size={14} />}
                                onClick={() => window.open(previewUrl(post), "_blank")}
                              >
                                查看页面
                              </DropdownMenu.Item>
                            )}
                            {post.status !== "published" ? (
                              <DropdownMenu.Item onClick={() => changeStatus(post, "published")}>
                                立即发布
                              </DropdownMenu.Item>
                            ) : (
                              <DropdownMenu.Item onClick={() => changeStatus(post, "draft")}>
                                转为草稿
                              </DropdownMenu.Item>
                            )}
                            {post.status !== "trash" && (
                              <DropdownMenu.Item onClick={() => changeStatus(post, "trash")}>
                                移入回收站
                              </DropdownMenu.Item>
                            )}
                            <DropdownMenu.Separator />
                            <DropdownMenu.Item
                              variant="danger"
                              icon={<Trash size={14} />}
                              onClick={() => setDeleteTarget(post)}
                            >
                              永久删除
                            </DropdownMenu.Item>
                          </DropdownMenu.Content>
                        </DropdownMenu>
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
            </div>
          </>
        )}
        {!loading && items.length > 0 && (
          <PaginationBar page={page} perPage={perPage} total={total} onPage={setPage} />
        )}
      </LayerCard>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="永久删除内容"
        description={
          <>
            将永久删除《{deleteTarget?.title}》及其评论、版本记录。此操作无法撤销。
          </>
        }
        onConfirm={confirmDelete}
      />
    </div>
  );
}
