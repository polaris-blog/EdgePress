import type { Env } from "../types";
import { all, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { slugify, uniqueSlug } from "../lib/text";

export interface Category {
  id: number;
  name: string;
  slug: string;
  description: string;
  parent_id: number | null;
  sort_order: number;
  post_count?: number;
}

export interface Tag {
  id: number;
  name: string;
  slug: string;
  description: string;
  post_count?: number;
}

export async function listCategories(env: Env, withCounts = true): Promise<Category[]> {
  if (!withCounts) {
    return all<Category>(
      env.DB,
      "SELECT id, name, slug, description, parent_id, sort_order FROM categories ORDER BY sort_order ASC, name ASC",
    );
  }
  return all<Category>(
    env.DB,
    `SELECT c.id, c.name, c.slug, c.description, c.parent_id, c.sort_order,
            COUNT(p.id) AS post_count
     FROM categories c LEFT JOIN posts p ON p.category_id = c.id AND p.status = 'published' AND p.type = 'post'
     GROUP BY c.id ORDER BY c.sort_order ASC, c.name ASC`,
  );
}

async function uniqueCategorySlug(env: Env, desired: string, excludeId = 0): Promise<string> {
  const base = slugify(desired);
  const rows = await all<{ slug: string }>(env.DB, "SELECT slug FROM categories WHERE slug LIKE ? AND id <> ?", `${base}%`, excludeId);
  return uniqueSlug(base, rows.map((row) => row.slug));
}

export async function saveCategory(
  env: Env,
  input: { id?: number; name: string; slug?: string; description?: string; parent_id?: number | null; sort_order?: number },
): Promise<number> {
  if (input.id) {
    // Fields the editor does not send must keep their stored value: writing
    // `?? 0` / `?? null` here silently reset sort order and parent on every save.
    const existing = await first<Category>(env.DB, "SELECT * FROM categories WHERE id = ?", input.id);
    const slug = input.slug
      ? await uniqueCategorySlug(env, input.slug, input.id)
      : existing?.slug ?? slugify(input.name);
    await run(
      env.DB,
      "UPDATE categories SET name = ?, slug = ?, description = ?, parent_id = ?, sort_order = ? WHERE id = ?",
      input.name,
      slug,
      input.description ?? existing?.description ?? "",
      input.parent_id === undefined ? (existing?.parent_id ?? null) : input.parent_id,
      input.sort_order ?? existing?.sort_order ?? 0,
      input.id,
    );
    return input.id;
  }
  const slug = await uniqueCategorySlug(env, input.slug || input.name);
  const result = await run(
    env.DB,
    "INSERT INTO categories (name, slug, description, parent_id, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    input.name,
    slug,
    input.description ?? "",
    input.parent_id ?? null,
    input.sort_order ?? 0,
    nowIso(),
  );
  return Number(result.meta.last_row_id ?? 0);
}

export async function deleteCategory(env: Env, id: number) {
  await run(env.DB, "DELETE FROM categories WHERE id = ?", id);
}

export async function listTags(env: Env, withCounts = true): Promise<Tag[]> {
  if (!withCounts) {
    return all<Tag>(env.DB, "SELECT id, name, slug, description FROM tags ORDER BY name COLLATE NOCASE ASC");
  }
  return all<Tag>(
    env.DB,
    `SELECT t.id, t.name, t.slug, t.description, COUNT(p.id) AS post_count
     FROM tags t LEFT JOIN post_tags pt ON pt.tag_id = t.id
     LEFT JOIN posts p ON p.id = pt.post_id AND p.status = 'published' AND p.type = 'post'
     GROUP BY t.id HAVING post_count > 0 ORDER BY post_count DESC, t.name ASC`,
  );
}

export async function saveTag(
  env: Env,
  input: { id?: number; name: string; slug?: string; description?: string },
): Promise<number> {
  if (input.id) {
    // Same rule as categories: an omitted field keeps its stored value.
    const existing = await first<Tag>(env.DB, "SELECT * FROM tags WHERE id = ?", input.id);
    await run(
      env.DB,
      "UPDATE tags SET name = ?, slug = ?, description = ? WHERE id = ?",
      input.name,
      input.slug ? slugify(input.slug) : existing?.slug ?? slugify(input.name),
      input.description ?? existing?.description ?? "",
      input.id,
    );
    return input.id;
  }
  const base = slugify(input.slug || input.name);
  const rows = await all<{ slug: string }>(env.DB, "SELECT slug FROM tags WHERE slug LIKE ?", `${base}%`);
  const slug = uniqueSlug(base, rows.map((row) => row.slug));
  const result = await run(
    env.DB,
    "INSERT INTO tags (name, slug, description, created_at) VALUES (?, ?, ?, ?)",
    input.name,
    slug,
    input.description ?? "",
    nowIso(),
  );
  return Number(result.meta.last_row_id ?? 0);
}

export async function deleteTag(env: Env, id: number) {
  await run(env.DB, "DELETE FROM tags WHERE id = ?", id);
}

export async function getCategoryBySlug(env: Env, slug: string): Promise<Category | null> {
  return first<Category>(env.DB, "SELECT * FROM categories WHERE slug = ?", slug);
}

export async function getTagBySlug(env: Env, slug: string): Promise<Tag | null> {
  return first<Tag>(env.DB, "SELECT * FROM tags WHERE slug = ?", slug);
}
