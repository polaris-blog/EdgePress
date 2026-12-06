import { describe, expect, it } from "vitest";
import { getApprovedCommentTree } from "../src/worker/repositories/comments";
import type { Env } from "../src/worker/types";

interface Row {
  id: number;
  post_id: number;
  parent_id: number | null;
  author_name: string;
  content: string;
  is_admin: number;
  status: string;
  created_at: string;
  author_email?: string;
  ip?: string;
  user_agent?: string;
}

function fakeEnv(rows: Row[]): Env {
  const db = {
    prepare() {
      return {
        bind() {
          return { all: async () => ({ results: rows }) };
        },
      };
    },
  } as unknown as D1Database;
  return { DB: db } as unknown as Env;
}

function row(id: number, parentId: number | null, content = `c${id}`): Row {
  return {
    id,
    post_id: 1,
    parent_id: parentId,
    author_name: `user${id}`,
    content,
    is_admin: 0,
    status: "approved",
    created_at: `2026-01-0${id}T00:00:00.000Z`,
    author_email: "private@example.com",
    ip: "203.0.113.1",
    user_agent: "secret-agent",
  };
}

function flatten(tree: Awaited<ReturnType<typeof getApprovedCommentTree>>): number[] {
  const ids: number[] = [];
  for (const comment of tree) {
    ids.push(comment.id);
    for (const reply of comment.replies ?? []) ids.push(reply.id);
  }
  return ids.sort((a, b) => a - b);
}

describe("getApprovedCommentTree", () => {
  it("renders every approved comment, including replies to replies", async () => {
    // 1 (root) <- 2 (reply) <- 3 (reply to a reply)
    const tree = await getApprovedCommentTree(fakeEnv([row(1, null), row(2, 1), row(3, 2)]), 1);
    expect(flatten(tree)).toEqual([1, 2, 3]);
    expect(tree).toHaveLength(1);
    expect(tree[0].replies?.map((reply) => reply.id).sort()).toEqual([2, 3]);
  });

  it("promotes replies whose parent is no longer approved", async () => {
    // Comment 2 was marked as spam, so its reply must not vanish with it.
    const tree = await getApprovedCommentTree(fakeEnv([row(1, null), row(3, 2)]), 1);
    expect(flatten(tree)).toEqual([1, 3]);
  });

  it("never exposes private comment fields to templates", async () => {
    const tree = await getApprovedCommentTree(fakeEnv([row(1, null)]), 1);
    expect(tree[0].author_email).toBe("");
    expect(tree[0].ip).toBe("");
    expect(tree[0].user_agent).toBe("");
    expect(tree[0].author_name).toBe("user1");
  });

  it("survives a parent cycle without looping forever", async () => {
    const tree = await getApprovedCommentTree(fakeEnv([row(1, 2), row(2, 1)]), 1);
    expect(flatten(tree)).toEqual([1, 2]);
  });
});
