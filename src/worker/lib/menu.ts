import type { MenuItem } from "../../shared/types";

export const MENU_ITEM_LIMIT = 12;
const LABEL_LIMIT = 40;

/**
 * Menu items end up in `href`, so the URL scheme must be restricted: without
 * this a stored `javascript:` link would only need a click to execute.
 * Returns null for anything that is not a site path or an explicit web/mailto
 * target.
 */
export function normalizeMenuUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^mailto:[^\s]+@[^\s]+$/i.test(value)) return value;
  // Site-relative path. "//host" is protocol-relative and must be rejected.
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  return null;
}

/** Trims, drops invalid entries and caps the list length. */
export function sanitizeMenu(input: unknown): MenuItem[] {
  if (!Array.isArray(input)) return [];
  const items: MenuItem[] = [];
  for (const entry of input) {
    if (items.length >= MENU_ITEM_LIMIT) break;
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const label = String(record.label ?? "").trim().replace(/\s+/g, " ").slice(0, LABEL_LIMIT);
    const url = normalizeMenuUrl(String(record.url ?? ""));
    if (!label || !url) continue;
    items.push({ label, url });
  }
  return items;
}
