import type { Env } from "../types";
import type { Paginated } from "../../shared/types";
import { all, count, countWithRows, first, prepare, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { escapeLike } from "../lib/text";
import { normalizePage, pageOffset } from "../lib/pagination";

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
  const page = normalizePage(options.page);
  const perPage = Math.min(100, Math.max(1, Math.trunc(options.perPage ?? 20)));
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
  const { total, rows } = await countWithRows<CommentRecord>(
    env.DB,
    prepare(env.DB, `SELECT COUNT(*) AS n FROM comments c JOIN posts p ON p.id = c.post_id WHERE ${whereSql}`, ...params),
    prepare(
      env.DB,
      `SELECT c.*, p.title AS post_title, p.slug AS post_slug
       FROM comments c JOIN posts p ON p.id = c.post_id
       WHERE ${whereSql} ORDER BY c.created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      pageOffset(page, perPage),
    ),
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

/**
 * Public comment tree, flattened to the two levels every built-in theme renders.
 *
 * A reply to a reply used to disappear entirely, and so did every reply whose
 * parent was later marked as spam or deleted. Both are now attached to the
 * nearest visible ancestor (or promoted to top level when the parent is gone),
 * so an approved comment is always rendered exactly once.
 */
export async function getApprovedCommentTree(env: Env, postId: number): Promise<CommentRecord[]> {
  const rows = await all<CommentRecord>(
    env.DB,
    `SELECT id, post_id, parent_id, author_name, content, is_admin, status, created_at
     FROM comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at ASC`,
    postId,
  );
  const byId = new Map<number, CommentRecord>();
  for (const row of rows) {
    byId.set(row.id, {
      ...row,
      // Only public fields reach the template: never expose author_email, ip or
      // user_agent to themes/plugins rendering the page.
      author_email: "",
      author_url: "",
      ip: "",
      user_agent: "",
      replies: [],
    });
  }
  const roots: CommentRecord[] = [];
  const children = new Map<number, CommentRecord[]>();
  for (const comment of byId.values()) {
    // Walk up to the visible root: either a parentless comment or one whose
    // parent is no longer part of the approved set. The depth cap replaces the
    // per-comment Set that was allocated only to survive parent cycles.
    let rootId: number | null = null;
    let cursor = comment.parent_id;
    let depth = 0;
    while (cursor !== null && cursor !== undefined && byId.has(cursor) && depth < 8) {
      depth += 1;
      const parent = byId.get(cursor)!;
      if (parent.parent_id === null || parent.parent_id === undefined || !byId.has(parent.parent_id)) {
        rootId = parent.id;
        break;
      }
      cursor = parent.parent_id;
    }
    if (rootId === null) {
      roots.push(comment);
      continue;
    }
    const list = children.get(rootId) ?? [];
    list.push(comment);
    children.set(rootId, list);
  }
  return roots.map((root) => ({ ...root, replies: children.get(root.id) ?? [] }));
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
