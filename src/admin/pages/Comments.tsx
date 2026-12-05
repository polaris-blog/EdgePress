import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Dialog, Input, InputArea, LayerCard, Table, Tabs } from "@cloudflare/kumo";
import {
  ArrowClockwise,
  ChatCircleDots,
  Check,
  MagnifyingGlass,
  Prohibit,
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
import type { Comment, Paginated } from "../lib/types";

const TABS = [
  { value: "all", label: "全部" },
  { value: "pending", label: "待审核" },
  { value: "approved", label: "已通过" },
  { value: "spam", label: "垃圾评论" },
];

export default function CommentsPage() {
  const toast = useToast();
  const [status, setStatus] = useState("all");
  const [items, setItems] = useState<Comment[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Comment | null>(null);
  const [replyTarget, setReplyTarget] = useState<Comment | null>(null);
  const [reply, setReply] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 350);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), perPage: "20", status, q: query });
      const result = await api<Paginated<Comment>>(`/admin/comments?${params.toString()}`);
      setItems(result.items);
      setTotal(result.total);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "加载评论失败。");
    } finally {
      setLoading(false);
    }
  }, [page, status, query]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [status, query]);

  async function moderate(comment: Comment, next: "approved" | "spam" | "pending") {
    try {
      await api(`/admin/comments/${comment.id}`, { method: "PATCH", body: { status: next } });
      toast(next === "approved" ? "评论已通过" : next === "spam" ? "已标记为垃圾评论" : "已转为待审核");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "操作失败", "error");
    }
  }

  async function remove() {
    if (!deleteTarget) return;
    try {
      await api(`/admin/comments/${deleteTarget.id}`, { method: "DELETE" });
      toast("评论已删除");
      setDeleteTarget(null);
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "删除失败", "error");
    }
  }

  async function submitReply() {
    if (!replyTarget || !reply.trim()) return;
    setReplyBusy(true);
    try {
      await api(`/admin/comments/${replyTarget.id}/reply`, { body: { content: reply.trim() } });
      toast("回复已发布");
      setReplyTarget(null);
      setReply("");
      await load();
    } catch (cause) {
      toast(cause instanceof ApiError ? cause.message : "回复失败", "error");
    } finally {
      setReplyBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="评论"
        description="审核、回复与清理评论。评论审核策略可在设置中调整。"
        actions={
          <Button variant="ghost" icon={<ArrowClockwise size={15} />} onClick={load}>
            刷新
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Tabs tabs={TABS} value={status} onValueChange={setStatus} variant="underline" size="sm" />
        <div className="ml-auto min-w-[240px]">
          <div className="relative">
            <MagnifyingGlass size={15} className="absolute top-1/2 left-3 -translate-y-1/2 text-kumo-subtle" />
            <Input
              aria-label="搜索评论"
              placeholder="搜索作者、内容或文章…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full pl-9"
            />
          </div>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={load} />}

      <LayerCard className="overflow-hidden p-0">
        {loading ? (
          <LoadingRows rows={6} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ChatCircleDots size={40} />}
            title="没有匹配的评论"
            description="调整筛选条件，或等待读者留下第一条评论。"
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>评论</Table.Head>
                  <Table.Head>文章</Table.Head>
                  <Table.Head>状态</Table.Head>
                  <Table.Head>时间</Table.Head>
                  <Table.Head>操作</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((comment) => (
                  <Table.Row key={comment.id}>
                    <Table.Cell>
                      <div className="max-w-[420px]">
                        <div className="flex items-center gap-2">
                          <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-kumo-tint text-[10px] font-bold text-kumo-brand">
                            {comment.author_name.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="text-sm font-medium text-kumo-strong">{comment.author_name}</span>
                          {comment.is_admin === 1 && <span className="text-[10px] text-kumo-brand">博主</span>}
                          {comment.parent_id && (
                            <span className="rounded bg-kumo-tint px-1.5 py-0.5 text-[10px] text-kumo-subtle">回复</span>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-kumo-subtle">{comment.content}</p>
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <Link
                        to={`/posts/${comment.post_id}`}
                        className="block max-w-[220px] truncate text-xs text-kumo-link hover:underline"
                      >
                        {comment.post_title ?? `#${comment.post_id}`}
                      </Link>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge status={comment.status} />
                    </Table.Cell>
                    <Table.Cell className="text-xs whitespace-nowrap text-kumo-subtle">
                      {formatDateTime(comment.created_at)}
                    </Table.Cell>
                    <Table.Cell>
                      <div className="flex flex-wrap items-center gap-1">
                        {comment.status !== "approved" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            icon={<Check size={14} />}
                            onClick={() => moderate(comment, "approved")}
                          >
                            通过
                          </Button>
                        )}
                        <Button size="xs" variant="ghost" onClick={() => setReplyTarget(comment)}>
                          回复
                        </Button>
                        {comment.status !== "spam" && (
                          <Button
                            size="xs"
                            variant="ghost"
                            icon={<Prohibit size={14} />}
                            onClick={() => moderate(comment, "spam")}
                          >
                            垃圾
                          </Button>
                        )}
                        <Button
                          size="xs"
                          variant="ghost"
                          icon={<Trash size={14} />}
                          onClick={() => setDeleteTarget(comment)}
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
        {!loading && items.length > 0 && (
          <PaginationBar page={page} perPage={20} total={total} onPage={setPage} />
        )}
      </LayerCard>

      <Dialog.Root open={Boolean(replyTarget)} onOpenChange={(open) => !open && setReplyTarget(null)}>
        <Dialog size="lg" className="p-6">
          <Dialog.Title className="text-lg font-semibold text-kumo-strong">回复评论</Dialog.Title>
          <Dialog.Description className="mt-1 text-xs text-kumo-subtle">
            回复将直接显示在前台，并标记为博主。
          </Dialog.Description>
          {replyTarget && (
            <div className="mt-3 rounded-lg bg-kumo-recessed p-3 text-xs leading-relaxed text-kumo-subtle">
              <strong className="text-kumo-default">{replyTarget.author_name}：</strong>
              {replyTarget.content}
            </div>
          )}
          <InputArea
            label="回复内容"
            value={reply}
            onChange={(event) => setReply(event.target.value)}
            minRows={4}
            className="mt-4"
            placeholder="写下你的回复…"
          />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReplyTarget(null)}>
              取消
            </Button>
            <Button variant="primary" loading={replyBusy} onClick={submitReply}>
              发布回复
            </Button>
          </div>
        </Dialog>
      </Dialog.Root>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="删除评论"
        description={`确定删除 ${deleteTarget?.author_name} 的评论吗？其下的回复也会被删除。`}
        onConfirm={remove}
      />
    </div>
  );
}
