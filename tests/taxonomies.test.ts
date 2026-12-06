import { describe, expect, it } from "vitest";
import { saveCategory, saveTag } from "../src/worker/repositories/taxonomies";
import type { Env } from "../src/worker/types";

interface Statement {
  sql: string;
  values: unknown[];
}

/** Records every prepared statement and answers the lookup with `existing`. */
function fakeEnv(existing: Record<string, unknown> | null): { env: Env; statements: Statement[] } {
  const statements: Statement[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          statements.push({ sql, values });
          return {
            first: async () => existing,
            all: async () => ({ results: [] }),
            run: async () => ({ success: true, meta: { changes: 1, last_row_id: 1 } }),
          };
        },
      };
    },
  } as unknown as D1Database;
  return { env: { DB: db } as unknown as Env, statements };
}

const stored = {
  id: 5,
  name: "工程实践",
  slug: "engineering",
  description: "旧描述",
  parent_id: 2,
  sort_order: 40,
  created_at: "2026-01-01T00:00:00.000Z",
};

describe("saveCategory", () => {
  it("keeps sort order, parent and slug when the editor omits them", async () => {
    const { env, statements } = fakeEnv(stored);
    const id = await saveCategory(env, { id: 5, name: "工程实践（改名）" });
    expect(id).toBe(5);
    const update = statements.find((statement) => statement.sql.startsWith("UPDATE categories"));
    expect(update).toBeDefined();
    const [, slug, description, parentId, sortOrder] = update!.values;
    expect(slug).toBe("engineering");
    expect(description).toBe("旧描述");
    expect(parentId).toBe(2);
    expect(sortOrder).toBe(40);
  });

  it("applies explicit values and clears the parent with null", async () => {
    const { env, statements } = fakeEnv(stored);
    await saveCategory(env, {
      id: 5,
      name: "工程实践",
      slug: "engineering",
      description: "新描述",
      parent_id: null,
      sort_order: 0,
    });
    const update = statements.find((statement) => statement.sql.startsWith("UPDATE categories"));
    const [, , description, parentId, sortOrder] = update!.values;
    expect(description).toBe("新描述");
    expect(parentId).toBeNull();
    expect(sortOrder).toBe(0);
  });

  it("inserts with defaults when creating", async () => {
    const { env, statements } = fakeEnv(null);
    const id = await saveCategory(env, { name: "随笔" });
    expect(id).toBe(1);
    const insert = statements.find((statement) => statement.sql.startsWith("INSERT INTO categories"));
    expect(insert).toBeDefined();
    expect(insert!.values).toContain("随笔");
  });
});

describe("saveTag", () => {
  const storedTag = {
    id: 7,
    name: "Cloudflare",
    slug: "cloudflare",
    description: "旧描述",
    created_at: "2026-01-01T00:00:00.000Z",
  };

  it("keeps slug and description when the editor omits them", async () => {
    const { env, statements } = fakeEnv(storedTag);
    const id = await saveTag(env, { id: 7, name: "Cloudflare Workers" });
    expect(id).toBe(7);
    const update = statements.find((statement) => statement.sql.startsWith("UPDATE tags"));
    const [, slug, description] = update!.values;
    expect(slug).toBe("cloudflare");
    expect(description).toBe("旧描述");
  });

  it("applies an explicit slug and description", async () => {
    const { env, statements } = fakeEnv(storedTag);
    await saveTag(env, { id: 7, name: "Workers", slug: "workers", description: "新描述" });
    const update = statements.find((statement) => statement.sql.startsWith("UPDATE tags"));
    const [, slug, description] = update!.values;
    expect(slug).toBe("workers");
    expect(description).toBe("新描述");
  });
});
