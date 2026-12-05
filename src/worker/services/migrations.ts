import initSql from "../../../migrations/0001_init.sql";
import quickjsPluginsSql from "../../../migrations/0002_quickjs_plugins.sql";
import tagLookupIndexSql from "../../../migrations/0003_tag_lookup_index.sql";
import pluginStateSql from "../../../migrations/0004_plugin_state.sql";
import type { Env } from "../types";
import { nowIso } from "../lib/dates";
import { backfillExamplePlugin } from "../repositories/plugins";
import { syncBuiltinThemes } from "../repositories/themes";

export interface Migration {
  id: string;
  name: string;
  sql: string;
}

// Append new migrations here. Never edit an applied migration: add a new one.
export const MIGRATIONS: Migration[] = [
  { id: "0001", name: "initial_schema", sql: initSql },
  { id: "0002", name: "quickjs_plugins", sql: quickjsPluginsSql },
  { id: "0003", name: "tag_lookup_index", sql: tagLookupIndexSql },
  { id: "0004", name: "plugin_state", sql: pluginStateSql },
];

let schemaReady = false;
let schemaCheck: Promise<void> | null = null;

/**
 * D1's exec() parser treats leading `--` comment lines as separate
 * statements in some setups. Strip comments before execution.
 */
function cleanSql(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .trim();
}

/** Splits a SQL script into statements without breaking quoted semicolons. */
function splitStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i++) {
    const char = sql[i];
    if (quote) {
      current += char;
      if (char === quote) {
        if (sql[i + 1] === quote) {
          current += sql[i + 1];
          i++;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (char === ";") {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = "";
      continue;
    }
    current += char;
  }
  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

/**
 * A migration is only ever applied once, but two isolates may cold-start at the
 * same moment. ALTER TABLE cannot use IF NOT EXISTS, so a concurrent duplicate
 * column error is expected and safe to ignore.
 */
function isIdempotentError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate column name/i.test(message) || /already exists/i.test(message);
}

async function applySql(env: Env, sql: string): Promise<void> {
  const statements = splitStatements(cleanSql(sql));
  const chunkSize = 25;
  for (let i = 0; i < statements.length; i += chunkSize) {
    const chunk = statements.slice(i, i + chunkSize).map((statement) => env.DB.prepare(statement));
    try {
      await env.DB.batch(chunk);
    } catch (error) {
      if (!isIdempotentError(error)) throw error;
      // Re-run the chunk statement by statement so one duplicated column does
      // not hide real failures in the remaining statements.
      for (const statement of chunk) {
        try {
          await statement.run();
        } catch (inner) {
          if (!isIdempotentError(inner)) throw inner;
        }
      }
    }
  }
}

export function resetSchemaFlag() {
  schemaReady = false;
  schemaCheck = null;
}

export async function getMigrationStatus(env: Env): Promise<{
  schemaExists: boolean;
  applied: { id: string; name: string; applied_at: string }[];
  pending: string[];
  error?: string;
}> {
  try {
    const result = await env.DB.prepare("SELECT id, name, applied_at FROM _edgepress_migrations ORDER BY id").all<{
      id: string;
      name: string;
      applied_at: string;
    }>();
    const applied = result.results ?? [];
    const appliedIds = new Set(applied.map((row) => row.id));
    return {
      schemaExists: true,
      applied,
      pending: MIGRATIONS.filter((migration) => !appliedIds.has(migration.id)).map((m) => m.id),
    };
  } catch (error) {
    return {
      schemaExists: false,
      applied: [],
      pending: MIGRATIONS.map((m) => m.id),
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Applies versioned migrations idempotently through D1 from inside the Worker.
 * This is what makes "zero local deployment" possible: a fresh browser visit
 * creates the schema, no shell required.
 */
export async function ensureSchema(env: Env): Promise<void> {
  if (schemaReady) return;
  // Concurrent requests inside the same isolate share one D1 check.
  if (schemaCheck) return schemaCheck;
  schemaCheck = (async () => {
    const status = await getMigrationStatus(env);
    const applied = new Set(status.applied.map((row) => row.id));
    const pending = MIGRATIONS.filter((migration) => !applied.has(migration.id));
    if (!pending.length) {
      // Warm path: no writes; the theme check is a single SELECT.
      schemaReady = true;
      await syncBuiltinThemes(env);
      return;
    }
    for (const migration of pending) {
      await applySql(env, migration.sql);
      await env.DB.prepare(
        "INSERT OR IGNORE INTO _edgepress_migrations (id, name, applied_at) VALUES (?, ?, ?)",
      )
        .bind(migration.id, migration.name, nowIso())
        .run();
    }
    // Only touch plugin rows when a migration actually ran, so a normal cold
    // start stays read-only.
    await backfillExamplePlugin(env);
    await syncBuiltinThemes(env);
    schemaReady = true;
  })();
  try {
    await schemaCheck;
  } finally {
    schemaCheck = null;
  }
}

export async function markMigration(env: Env, migrationId: string) {
  const migration = MIGRATIONS.find((m) => m.id === migrationId);
  if (!migration) return;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO _edgepress_migrations (id, name, applied_at) VALUES (?, ?, ?)",
  )
    .bind(migration.id, migration.name, nowIso())
    .run();
}
