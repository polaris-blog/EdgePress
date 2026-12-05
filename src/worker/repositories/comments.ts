import type { Env } from "../types";
import type { Paginated } from "../../shared/types";
import { all, count, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { escapeLike } from "../lib/text";

export interface CommentRecord {
  id: number;
  post_id: number;
  parent_id: number | null;
  author_name: string;
  author_email: string;
  author_url: string;
  content: string;
  is_admin: number;
  status: "pending" | "approved" | "spam";
  ip: string;
  user_agent: string;
  created_at: string;
  post_title?: string;
  post_slug?: string;
  replies?: CommentRecord[];
}

export async function listComments(
  env: Env,
  options: { status?: string; q?: string; page?: number; perPage?: number; postId?: number },
): Promise<Paginated<CommentRecord>> {
  const page = Math.max(1, options.page ?? 1);
  const perPage = Math.min(100, Math.max(1, options.perPage ?? 20));
  const where: string[] = ["1 = 1"];
  const params: unknown[] = [];
  if (options.status && options.status !== "all") {
    where.push("c.status = ?");
    params.push(options.status);
  }
  if (options.postId) {
    where.push("c.post_id = ?");
    params.push(options.postId);
  }
  if (options.q) {
    const like = `%${escapeLike(options.q)}%`;
    where.push(
      "(c.author_name LIKE ? ESCAPE '\\' OR c.content LIKE ? ESCAPE '\\' OR p.title LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  const whereSql = where.join(" AND ");
  const total = await count(
    env.DB,
    `SELECT COUNT(*) AS n FROM comments c JOIN posts p ON p.id = c.post_id WHERE ${whereSql}`,
    ...params,
  );
  const rows = await all<CommentRecord>(
    env.DB,
    `SELECT c.*, p.title AS post_title, p.slug AS post_slug
     FROM comments c JOIN posts p ON p.id = c.post_id
     WHERE ${whereSql} ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
    ...params,
    perPage,
    (page - 1) * perPage,
  );
  return { items: rows, page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) };
}

export async function getComment(env: Env, id: number): Promise<CommentRecord | null> {
  return first<CommentRecord>(env.DB, "SELECT * FROM comments WHERE id = ?", id);
}

export async function createComment(
  env: Env,
  input: {
    postId: number;
    parentId?: number | null;
    authorName: string;
    authorEmail?: string;
    authorUrl?: string;
    content: string;
    status?: "pending" | "approved" | "spam";
    isAdmin?: boolean;
    ip?: string;
    userAgent?: string;
  },
): Promise<number> {
  const timestamp = nowIso();
  const result = await run(
    env.DB,
    `INSERT INTO comments (post_id, parent_id, author_name, author_email, author_url, content, is_admin, status, ip, user_agent, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.postId,
    input.parentId ?? null,
    input.authorName.slice(0, 80),
    input.authorEmail ?? "",
    input.authorUrl ?? "",
    input.content.slice(0, 5000),
    input.isAdmin ? 1 : 0,
    input.status ?? "pending",
    input.ip ?? "",
    (input.userAgent ?? "").slice(0, 300),
    timestamp,
    timestamp,
  );
  return Number(result.meta.last_row_id ?? 0);
}

export async function setCommentStatus(env: Env, id: number, status: "pending" | "approved" | "spam") {
  await run(env.DB, "UPDATE comments SET status = ?, updated_at = ? WHERE id = ?", status, nowIso(), id);
}

export async function deleteComment(env: Env, id: number) {
  await run(env.DB, "DELETE FROM comments WHERE id = ?", id);
}

export async function getApprovedCommentTree(env: Env, postId: number): Promise<CommentRecord[]> {
  const rows = await all<CommentRecord>(
    env.DB,
    `SELECT id, post_id, parent_id, author_name, content, is_admin, status, created_at
     FROM comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at ASC`,
    postId,
  );
  const byParent = new Map<number | null, CommentRecord[]>();
  for (const row of rows) {
    const key = row.parent_id ?? null;
    const list = byParent.get(key) ?? [];
    // Only public fields reach the template: never expose author_email, ip or
    // user_agent to themes/plugins rendering the page.
    list.push({
      ...row,
      author_email: "",
      author_url: "",
      ip: "",
      user_agent: "",
      replies: [],
    });
    byParent.set(key, list);
  }
  const build = (parentId: number | null, depth: number): CommentRecord[] => {
    if (depth > 2) return [];
    return (byParent.get(parentId) ?? []).map((comment) => ({
      ...comment,
      replies: build(comment.id, depth + 1),
    }));
  };
  return build(null, 1);
}

export async function getCommentStats(env: Env) {
  const row = await first<{ total: number; pending: number; approved: number; spam: number }>(
    env.DB,
    `SELECT
       COUNT(*) AS total,
       COALESCE(SUM(status = 'pending'), 0) AS pending,
       COALESCE(SUM(status = 'approved'), 0) AS approved,
       COALESCE(SUM(status = 'spam'), 0) AS spam
     FROM comments`,
  );
  return {
    total: row?.total ?? 0,
    pending: row?.pending ?? 0,
    approved: row?.approved ?? 0,
    spam: row?.spam ?? 0,
  };
}

export async function getPendingComments(env: Env, limit = 5) {
  return all<CommentRecord>(
    env.DB,
    `SELECT c.*, p.title AS post_title, p.slug AS post_slug
     FROM comments c JOIN posts p ON p.id = c.post_id
     WHERE c.status = 'pending' ORDER BY c.created_at DESC LIMIT ?`,
    limit,
  );
}
