import type { Env } from "../types";
import type { ThemeConfig, ThemePackage } from "../../shared/theme";
import { all, first, run } from "../lib/db";
import { nowIso } from "../lib/dates";
import { BUILTIN_THEMES, DEFAULT_THEME } from "../theme/builtin";
import { clearTemplateCache } from "../theme/engine";
import { readThemeZip } from "../theme/package";
import { cacheDelete, cacheGet, cachePut } from "../services/cache";
import { getSettings, saveSettings } from "./settings";

const THEME_CACHE_KEY = "theme:active:v1";

export interface ThemeRow {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  package_json: string;
  config_json: string;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface ThemeRuntime {
  pkg: ThemePackage;
  config: ThemeConfig;
  css: string;
  vars: string;
  version: string;
  styleUrl: string;
}

export function validateThemePackage(input: unknown): { ok: true; theme: ThemePackage } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "主题包必须是 JSON 对象" };
  const candidate = input as Partial<ThemePackage>;
  if (!candidate.id || !/^[a-z0-9][a-z0-9-_]{1,39}$/i.test(candidate.id)) {
    return { ok: false, error: "主题 id 必须为 2-40 位字母、数字、- 或 _。" };
  }
  if (!candidate.name || typeof candidate.name !== "string") return { ok: false, error: "缺少主题名称。" };
  if (!candidate.version || typeof candidate.version !== "string") return { ok: false, error: "缺少主题版本。" };
  if (!candidate.files || typeof candidate.files !== "object") return { ok: false, error: "缺少主题文件（files）。" };
  if (!candidate.templates || typeof candidate.templates !== "object") return { ok: false, error: "缺少模板映射（templates）。" };
  const files = candidate.files as Record<string, string>;
  const templates = candidate.templates as Record<string, string>;
  let totalSize = 0;
  for (const [path, content] of Object.entries(files)) {
    if (typeof content !== "string") return { ok: false, error: `文件 ${path} 内容必须是字符串。` };
    if (path.includes("..") || path.startsWith("/")) return { ok: false, error: `非法文件路径：${path}` };
    totalSize += content.length;
  }
  if (totalSize > 600_000) return { ok: false, error: "主题包过大（超过 600KB）。" };
  if (!templates.index) return { ok: false, error: "主题必须提供 index 模板。" };
  for (const [key, path] of Object.entries(templates)) {
    if (typeof path !== "string" || !files[path]) return { ok: false, error: `模板 ${key} 指向的文件不存在：${path}` };
  }
  const settings = (candidate.settings ?? {}) as ThemePackage["settings"];
  for (const [key, setting] of Object.entries(settings)) {
    if (!setting || typeof setting !== "object" || !["color", "boolean", "text", "number", "select"].includes(setting.type)) {
      return { ok: false, error: `设置项 ${key} 的类型无效。` };
    }
  }
  return {
    ok: true,
    theme: {
      id: candidate.id,
      name: candidate.name,
      version: candidate.version,
      description: candidate.description ?? "",
      author: candidate.author ?? "",
      homepage: candidate.homepage ?? "",
      minVersion: candidate.minVersion ?? "1.0.0",
      templates,
      files,
      settings,
      defaults: (candidate.defaults ?? {}) as ThemePackage["defaults"],
      cssVarMap: (candidate.cssVarMap ?? {}) as Record<string, string>,
      capabilities: Array.isArray(candidate.capabilities) ? candidate.capabilities : [],
    },
  };
}

export function resolveThemeConfig(pkg: ThemePackage, config: ThemeConfig): ThemeConfig {
  const resolved: ThemeConfig = { ...pkg.defaults };
  for (const [key, setting] of Object.entries(pkg.settings ?? {})) {
    const value = config[key];
    if (value === undefined) continue;
    if (setting.type === "boolean") resolved[key] = value === true || value === "true";
    else if (setting.type === "number") {
      const num = Number(value);
      if (Number.isFinite(num)) resolved[key] = num;
    } else if (setting.type === "color") {
      if (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value)) resolved[key] = value;
    } else if (setting.type === "select") {
      if (setting.options?.some((option) => option.value === value)) resolved[key] = String(value);
    } else {
      resolved[key] = String(value).slice(0, 500);
    }
  }
  return resolved;
}

export function buildThemeVars(pkg: ThemePackage, config: ThemeConfig): string {
  const lines: string[] = [];
  for (const [settingKey, cssVar] of Object.entries(pkg.cssVarMap ?? {})) {
    const value = config[settingKey];
    if (typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) && /^--[a-z0-9-]+$/i.test(cssVar)) {
      lines.push(`${cssVar}: ${value};`);
    }
  }
  return lines.length ? `:root{${lines.join("")}}` : "";
}

/** Tiny stable hash so theme config edits bust the cached /theme.css URL. */
function configHash(config: ThemeConfig): string {
  const json = JSON.stringify(config);
  let hash = 5381;
  for (let i = 0; i < json.length; i += 1) hash = ((hash << 5) + hash + json.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

function toRuntime(row: { package_json: string; config_json: string }): ThemeRuntime | null {
  try {
    const pkg = JSON.parse(row.package_json) as ThemePackage;
    const storedConfig = JSON.parse(row.config_json || "{}") as ThemeConfig;
    const config = resolveThemeConfig(pkg, storedConfig);
    const css = pkg.files["assets/style.css"] ?? pkg.files["assets/main.css"] ?? "";
    return {
      pkg,
      config,
      css,
      vars: buildThemeVars(pkg, config),
      version: pkg.version,
      styleUrl: `/theme.css?v=${encodeURIComponent(`${pkg.id}-${pkg.version}-${configHash(config)}`)}`,
    };
  } catch {
    return null;
  }
}

export async function seedThemes(env: Env): Promise<void> {
  const timestamp = nowIso();
  for (const theme of BUILTIN_THEMES) {
    await run(
      env.DB,
      `INSERT INTO themes (id, name, version, description, author, package_json, config_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         version = excluded.version,
         description = excluded.description,
         author = excluded.author,
         package_json = excluded.package_json,
         updated_at = excluded.updated_at`,
      theme.id,
      theme.name,
      theme.version,
      theme.description,
      theme.author,
      JSON.stringify(theme),
      "{}",
      theme.id === DEFAULT_THEME.id ? "active" : "inactive",
      timestamp,
      timestamp,
    );
  }
  await cacheDelete(env.CACHE, [THEME_CACHE_KEY]);
}

/**
 * Built-in themes ship inside the Worker. When a deploy changes one (CSS or
 * template fixes), an already-installed site keeps the old copy in D1, so the
 * stored package is refreshed whenever a bundled version differs. Runs once per
 * isolate via ensureSchema(); the "no stale theme" path is a single SELECT.
 */
export async function syncBuiltinThemes(env: Env): Promise<void> {
  try {
    const rows = await all<{ id: string; version: string }>(env.DB, "SELECT id, version FROM themes");
    // Fresh install: installSite() seeds the curated defaults itself.
    if (!rows.length) return;
    const stored = new Map(rows.map((row) => [row.id, row.version]));
    if (!BUILTIN_THEMES.some((theme) => stored.get(theme.id) !== theme.version)) return;
    await seedThemes(env);
    clearTemplateCache();
  } catch {
    // Missing table or unavailable database: the next boot retries.
  }
}

export async function getActiveTheme(env: Env): Promise<ThemeRuntime> {
  const cached = await cacheGet<ThemeRuntime>(env.CACHE, THEME_CACHE_KEY);
  if (cached?.pkg) return cached;
  const settings = await getSettings(env);
  const activeId = settings.active_theme || DEFAULT_THEME.id;
  let row: ThemeRow | null = null;
  try {
    row = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE id = ? AND status = 'active'", activeId);
    if (!row) row = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE status = 'active' LIMIT 1");
    if (!row) row = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE id = ?", activeId);
  } catch {
    row = null;
  }
  if (!row) {
    return {
      pkg: DEFAULT_THEME,
      config: resolveThemeConfig(DEFAULT_THEME, {}),
      css: DEFAULT_THEME.files["assets/style.css"] ?? "",
      vars: buildThemeVars(DEFAULT_THEME, resolveThemeConfig(DEFAULT_THEME, {})),
      version: DEFAULT_THEME.version,
      styleUrl: `/theme.css?v=${DEFAULT_THEME.id}-${DEFAULT_THEME.version}`,
    };
  }
  const runtime = toRuntime(row);
  if (!runtime) {
    return {
      pkg: DEFAULT_THEME,
      config: resolveThemeConfig(DEFAULT_THEME, {}),
      css: DEFAULT_THEME.files["assets/style.css"] ?? "",
      vars: buildThemeVars(DEFAULT_THEME, resolveThemeConfig(DEFAULT_THEME, {})),
      version: DEFAULT_THEME.version,
      styleUrl: `/theme.css?v=${DEFAULT_THEME.id}-${DEFAULT_THEME.version}`,
    };
  }
  // Long TTL: activate/install/config mutations delete this key explicitly,
  // which keeps daily KV writes far below the free-plan quota.
  await cachePut(env.CACHE, THEME_CACHE_KEY, runtime, 3600);
  return runtime;
}

export async function listThemes(env: Env) {
  let rows = await all<ThemeRow>(env.DB, "SELECT * FROM themes ORDER BY name ASC");
  if (!rows.length) {
    await seedThemes(env);
    rows = await all<ThemeRow>(env.DB, "SELECT * FROM themes ORDER BY name ASC");
  }
  return rows.map((row) => {
    let pkg: ThemePackage | null = null;
    try {
      pkg = JSON.parse(row.package_json) as ThemePackage;
    } catch {
      pkg = null;
    }
    return {
      id: row.id,
      name: row.name,
      version: row.version,
      description: row.description,
      author: row.author,
      status: row.status,
      settings: pkg?.settings ?? {},
      defaults: pkg?.defaults ?? {},
      config: row.config_json ? (JSON.parse(row.config_json) as ThemeConfig) : {},
      templateKeys: Object.keys(pkg?.templates ?? {}),
      filesCount: Object.keys(pkg?.files ?? {}).length,
      updated_at: row.updated_at,
    };
  });
}

export async function activateTheme(env: Env, id: string): Promise<void> {
  const theme = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE id = ?", id);
  if (!theme) throw new Error("主题不存在");
  await env.DB.batch([
    env.DB.prepare("UPDATE themes SET status = 'inactive', updated_at = ? WHERE status = 'active'").bind(nowIso()),
    env.DB.prepare("UPDATE themes SET status = 'active', updated_at = ? WHERE id = ?").bind(nowIso(), id),
  ]);
  await saveSettings(env, { active_theme: id });
  await cacheDelete(env.CACHE, [THEME_CACHE_KEY, "settings:v1"]);
  clearTemplateCache();
}

export async function updateThemeConfig(env: Env, id: string, config: ThemeConfig): Promise<ThemeConfig> {
  const theme = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE id = ?", id);
  if (!theme) throw new Error("主题不存在");
  const pkg = JSON.parse(theme.package_json) as ThemePackage;
  const resolved = resolveThemeConfig(pkg, config);
  await run(env.DB, "UPDATE themes SET config_json = ?, updated_at = ? WHERE id = ?", JSON.stringify(resolved), nowIso(), id);
  await cacheDelete(env.CACHE, [THEME_CACHE_KEY]);
  clearTemplateCache();
  return resolved;
}

/** Installs a `.zip` theme package (theme.json + templates/assets). */
export async function installThemeZip(env: Env, archive: ArrayBuffer): Promise<ThemePackage> {
  const { manifest, files } = await readThemeZip(archive);
  return installTheme(env, { ...manifest, files });
}

export async function installTheme(env: Env, input: unknown): Promise<ThemePackage> {
  const validation = validateThemePackage(input);
  if (!validation.ok) throw new Error(validation.error);
  const theme = validation.theme;
  const timestamp = nowIso();
  const existing = await first<ThemeRow>(env.DB, "SELECT id FROM themes WHERE id = ?", theme.id);
  await run(
    env.DB,
    `INSERT INTO themes (id, name, version, description, author, package_json, config_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '{}', 'inactive', ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, version = excluded.version,
       description = excluded.description, author = excluded.author, package_json = excluded.package_json,
       updated_at = excluded.updated_at`,
    theme.id,
    theme.name,
    theme.version,
    theme.description,
    theme.author,
    JSON.stringify(theme),
    timestamp,
    timestamp,
  );
  await cacheDelete(env.CACHE, [THEME_CACHE_KEY]);
  clearTemplateCache();
  if (!existing) {
    // Newly installed themes stay inactive until explicitly enabled.
  }
  return theme;
}

export async function deleteTheme(env: Env, id: string): Promise<void> {
  if (id === DEFAULT_THEME.id) throw new Error("默认主题不能删除");
  const theme = await first<ThemeRow>(env.DB, "SELECT * FROM themes WHERE id = ?", id);
  if (!theme) throw new Error("主题不存在");
  if (theme.status === "active") throw new Error("不能删除正在使用的主题");
  await run(env.DB, "DELETE FROM themes WHERE id = ?", id);
  await cacheDelete(env.CACHE, [THEME_CACHE_KEY]);
}
