import type { Env } from "../types";
import type { Paginated } from "../../shared/types";
import { all, count, countWithRows, first, prepare, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { escapeLike } from "../lib/text";
import { normalizePage, pageOffset } from "../lib/pagination";

export interface MediaRecord {
  id: number;
  storage_key: string;
  filename: string;
  mime_type: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  uploaded_by: number | null;
  created_at: string;
  url?: string;
}

export async function listMedia(
  env: Env,
  options: { page?: number; perPage?: number; q?: string; mime?: string } = {},
): Promise<Paginated<MediaRecord>> {
  const page = normalizePage(options.page);
  const perPage = Math.min(100, Math.max(1, Math.trunc(options.perPage ?? 24)));
  const where: string[] = ["1 = 1"];
  const params: unknown[] = [];
  if (options.q) {
    const like = `%${escapeLike(options.q)}%`;
    where.push("(filename LIKE ? ESCAPE '\\' OR alt LIKE ? ESCAPE '\\')");
    params.push(like, like);
  }
  if (options.mime === "image") {
    where.push("mime_type LIKE 'image/%'");
  } else if (options.mime) {
    where.push("mime_type LIKE ?");
    params.push(`${options.mime}/%`);
  }
  const whereSql = where.join(" AND ");
  const { total, rows } = await countWithRows<MediaRecord>(
    env.DB,
    prepare(env.DB, `SELECT COUNT(*) AS n FROM media WHERE ${whereSql}`, ...params),
    prepare(
      env.DB,
      `SELECT * FROM media WHERE ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      perPage,
      pageOffset(page, perPage),
    ),
  );
  return {
    items: rows.map((row) => ({
      ...row,
      url: `/media/${row.storage_key.replace(/^media\//, "")}`,
    })),
    page,
    perPage,
    total,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
  };
}

export async function getMedia(env: Env, id: number): Promise<MediaRecord | null> {
  return first<MediaRecord>(env.DB, "SELECT * FROM media WHERE id = ?", id);
}

export async function createMedia(
  env: Env,
  input: {
    storageKey: string;
    filename: string;
    mimeType: string;
    size: number;
    width?: number | null;
    height?: number | null;
    alt?: string;
    uploadedBy: number | null;
  },
): Promise<number> {
  const result = await run(
    env.DB,
    `INSERT INTO media (storage_key, filename, mime_type, size, width, height, alt, uploaded_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    input.storageKey,
    input.filename,
    input.mimeType,
    input.size,
    input.width ?? null,
    input.height ?? null,
    input.alt ?? "",
    input.uploadedBy,
    nowIso(),
  );
  return Number(result.meta.last_row_id ?? 0);
}

export async function deleteMedia(env: Env, id: number): Promise<MediaRecord | null> {
  const media = await getMedia(env, id);
  if (!media) return null;
  if (env.STORAGE) {
    await env.STORAGE.delete(media.storage_key);
  }
  await run(env.DB, "DELETE FROM media WHERE id = ?", id);
  return media;
}

export async function getMediaStats(env: Env) {
  const row = await first<{ total: number; bytes: number }>(
    env.DB,
    "SELECT COUNT(*) AS total, COALESCE(SUM(size), 0) AS bytes FROM media",
  );
  return { total: row?.total ?? 0, bytes: row?.bytes ?? 0 };
}
