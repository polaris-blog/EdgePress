import { SETTINGS_DEFAULTS } from "../../shared/settings";
import type { SiteSettings } from "../../shared/types";
import type { Env } from "../types";
import { all, first } from "../lib/db";
import { nowIso } from "../lib/dates";
import { cacheDelete, cacheGet, cachePut, clearMemoryCache } from "../services/cache";

const CACHE_KEY = "settings:v1";
const CACHE_TTL = 300;
export const MAX_HERO_IMAGES = 5;

/**
 * Absolute http(s) URL or a same-origin path. `//host` is protocol-relative and
 * would leave the site, so it is rejected like any other scheme.
 */
export function sanitizeImageUrl(value: string): string | null {
  const url = value.trim().slice(0, 500);
  if (!url) return null;
  if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
  if (url.startsWith("/") && !url.startsWith("//")) return url;
  return null;
}

/** Coalesces concurrent cold-start reads so one isolate reads KV/D1 once. */
let inflight: Promise<SiteSettings> | null = null;

function normalize(record: Record<string, unknown>): SiteSettings {
  const settings = { ...SETTINGS_DEFAULTS } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(record)) {
    if (!(key in SETTINGS_DEFAULTS)) continue;
    const fallback = (SETTINGS_DEFAULTS as unknown as Record<string, unknown>)[key];
    if (typeof fallback === "number") {
      const num = typeof value === "number" ? value : Number(value);
      settings[key] = Number.isFinite(num) ? num : fallback;
    } else if (typeof fallback === "boolean") {
      settings[key] = value === true || value === "true" || value === 1;
    } else if (Array.isArray(fallback)) {
      settings[key] = Array.isArray(value) ? value : fallback;
    } else {
      settings[key] = typeof value === "string" ? value : String(value ?? "");
    }
  }
  settings.posts_per_page = Math.min(50, Math.max(1, Number(settings.posts_per_page) || 8));
  settings.content_version = String(settings.content_version ?? "1");
  // Image paths come from the settings table and from backups: keep only
  // strings the theme can safely put into an attribute.
  settings.site_favicon = sanitizeImageUrl(String(settings.site_favicon ?? "")) ?? "";
  const heroes = Array.isArray(settings.hero_images) ? settings.hero_images : [];
  settings.hero_images = heroes
    .map((item) => sanitizeImageUrl(typeof item === "string" ? item : ""))
    .filter((item): item is string => Boolean(item))
    .slice(0, MAX_HERO_IMAGES);
  return settings as unknown as SiteSettings;
}

async function loadSettings(env: Env): Promise<SiteSettings> {
  try {
    const rows = await all<{ key: string; value: string }>(env.DB, "SELECT key, value FROM settings");
    const record: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        record[row.key] = JSON.parse(row.value);
      } catch {
        record[row.key] = row.value;
      }
    }
    return normalize(record);
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

export async function getSettings(env: Env, useCache = true): Promise<SiteSettings> {
  // `useCache === false` means "read what I just wrote": never join an
  // in-flight read that may predate the write.
  if (!useCache) return loadSettings(env);
  const cached = await cacheGet<SiteSettings>(env.CACHE, CACHE_KEY);
  if (cached) return normalize(cached as unknown as Record<string, unknown>);
  if (!inflight) {
    inflight = loadSettings(env);
    // Clear after settling so the next cold read can retry instead of
    // reusing a rejected promise.
    inflight.then(
      () => {
        inflight = null;
      },
      () => {
        inflight = null;
      },
    );
  }
  return inflight;
}

export async function saveSettings(env: Env, patch: Partial<SiteSettings>): Promise<SiteSettings> {
  const timestamp = nowIso();
  const statements: D1PreparedStatement[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in SETTINGS_DEFAULTS)) continue;
    statements.push(
      env.DB.prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      ).bind(key, JSON.stringify(value), timestamp),
    );
  }
  if (statements.length) await env.DB.batch(statements);
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  const settings = await loadSettings(env);
  // Write-through on mutation only: read paths no longer spend KV write quota
  // (free plan: 1,000 writes/day) every time the five-minute TTL lapses.
  await cachePut(env.CACHE, CACHE_KEY, settings, CACHE_TTL);
  return settings;
}

export async function initializeSettings(env: Env): Promise<void> {
  const timestamp = nowIso();
  const statements = Object.entries(SETTINGS_DEFAULTS).map(([key, value]) =>
    env.DB.prepare(
      "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
    ).bind(key, JSON.stringify(value), timestamp),
  );
  await env.DB.batch(statements);
  await cacheDelete(env.CACHE, [CACHE_KEY]);
}

/**
 * Rotates the content version used by every edge cache key.
 *
 * The increment runs inside a single SQL statement: a read-modify-write would
 * let two concurrent publishes compute the same version, which keeps the pages
 * rendered before one of them reachable in the Cache API for the full TTL.
 */
export async function bumpContentVersion(env: Env): Promise<string> {
  const timestamp = nowIso();
  let next: string;
  try {
    const row = await first<{ value: string }>(
      env.DB,
      `INSERT INTO settings (key, value, updated_at) VALUES ('content_version', '"2"', ?)
       ON CONFLICT(key) DO UPDATE SET
         value = json_quote(COALESCE(CAST(json_extract(settings.value, '$') AS INTEGER), 0) + 1),
         updated_at = excluded.updated_at
       RETURNING value`,
      timestamp,
    );
    next = String(JSON.parse(row?.value ?? '"2"'));
  } catch {
    // A row holding non-JSON text (hand-edited database) breaks json_extract;
    // fall back to the previous read-modify-write so publishing never fails.
    const settings = await getSettings(env, false);
    next = String(Number(settings.content_version || 0) + 1);
    await saveSettings(env, { content_version: next });
  }
  await cacheDelete(env.CACHE, [CACHE_KEY]);
  // Content changed: drop per-isolate aggregates (taxonomies, site totals) so
  // the next render recomputes them instead of serving stale counts.
  clearMemoryCache();
  return next;
}
