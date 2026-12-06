/**
 * Restores the SQL snapshot produced by `buildSqlBackup`.
 *
 * The browser cannot write to D1 directly, so the file is uploaded back to the
 * Worker. Executing arbitrary SQL from an upload would be a remote code
 * execution surface, therefore every statement must match the exact shapes the
 * exporter emits (an allowlist), and the file must carry the EdgePress header.
 * All statements are idempotent (`OR REPLACE` / `OR IGNORE` / FTS rebuild), so a
 * partially applied import can simply be re-run.
 */
import type { Env } from "../types";
import { splitSqlStatements, stripLeadingComments } from "../lib/sql";

export const SQL_BACKUP_HEADER = "-- EdgePress SQL backup";
export const MAX_SQL_STATEMENTS = 20_000;

interface Rule {
  table: string;
  pattern: RegExp;
}

const RULE_TABLE_LIST = ["settings", "categories", "tags", "plugins", "posts", "comments"];

const RULES: Rule[] = [
  ...RULE_TABLE_LIST.map((table) => ({
    table,
    pattern: new RegExp(`^INSERT OR REPLACE INTO ${table} ?\\(`),
  })),
  { table: "post_tags", pattern: /^INSERT OR IGNORE INTO post_tags \(post_id, tag_id\) SELECT / },
  { table: "posts_fts", pattern: /^DELETE FROM posts_fts$/i },
  { table: "posts_fts", pattern: /^INSERT INTO posts_fts \(rowid, title, content, excerpt, tags\) SELECT / },
  {
    table: "settings",
    // Only the exact shape the exporter writes for the cache-busting version.
    pattern: /^UPDATE settings SET value = '(?:[^']|'')*', updated_at = '(?:[^']|'')*' WHERE key = 'content_version'$/i,
  },
];

const SKIPPED = new Set(["BEGIN TRANSACTION", "COMMIT", "BEGIN"]);

export interface SqlRestorePlan {
  statements: string[];
  tables: Record<string, number>;
}

export type SqlParseResult = { ok: true; plan: SqlRestorePlan } | { ok: false; error: string; index?: number };

export function parseSqlBackup(text: string): SqlParseResult {
  const source = text.replace(/^\uFEFF/, "").trim();
  if (!source) return { ok: false, error: "SQL 文件为空。" };
  if (!source.startsWith(SQL_BACKUP_HEADER)) {
    return { ok: false, error: "只接受 EdgePress 导出的 SQL 备份（缺少文件头标识）。" };
  }

  const raw = splitSqlStatements(source);
  if (raw.length > MAX_SQL_STATEMENTS) {
    return { ok: false, error: `SQL 语句超过 ${MAX_SQL_STATEMENTS} 条，请分批导入。` };
  }

  const statements: string[] = [];
  const tables: Record<string, number> = {};
  for (const entry of raw) {
    const statement = stripLeadingComments(entry);
    if (!statement) continue;
    if (SKIPPED.has(statement.toUpperCase())) continue;
    const rule = RULES.find((candidate) => candidate.pattern.test(statement));
    if (!rule) {
      return {
        ok: false,
        error: `SQL 备份包含无法识别的语句：${statement.slice(0, 80)}`,
      };
    }
    statements.push(statement);
    tables[rule.table] = (tables[rule.table] ?? 0) + 1;
  }

  if (!statements.length) return { ok: false, error: "SQL 备份没有可执行的内容。" };
  return { ok: true, plan: { statements, tables } };
}

/** Runs the allowlisted statements in batches; returns how many were applied. */
export async function applySqlBackup(env: Env, plan: SqlRestorePlan): Promise<number> {
  const chunkSize = 100;
  let applied = 0;
  for (let index = 0; index < plan.statements.length; index += chunkSize) {
    const chunk = plan.statements.slice(index, index + chunkSize);
    try {
      await env.DB.batch(chunk.map((statement) => env.DB.prepare(statement)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        `SQL 恢复在第 ${applied + 1} 条语句附近失败：${message}。已应用的 ${applied} 条均为幂等写入，可修正后重新导入。`,
      );
    }
    applied += chunk.length;
  }
  return applied;
}
