/**
 * Shared configuration schema used by themes and QuickJS plugins.
 *
 * Both used to keep their own copy of "validate a value against a declared
 * setting". One implementation keeps the admin form, the manifest validator and
 * the write route in agreement, so a plugin can never persist a value the UI
 * cannot render (or the reverse).
 */

export type ConfigSettingType = "color" | "boolean" | "text" | "number" | "select" | "images";

export type ConfigValue = string | number | boolean | string[];

export interface ConfigSetting {
  type: ConfigSettingType;
  label?: string;
  default: ConfigValue;
  description?: string;
  options?: { label: string; value: string }[];
}

export type ConfigValues = Record<string, ConfigValue>;

export const CONFIG_SETTING_TYPES: ConfigSettingType[] = ["color", "boolean", "text", "number", "select", "images"];
export const MAX_CONFIG_SETTINGS = 20;
export const MAX_CONFIG_TEXT = 500;
/** Image lists (hero banners) are capped so a theme cannot bloat page weight. */
export const MAX_IMAGE_LIST = 5;

export function isConfigSettingType(value: unknown): value is ConfigSettingType {
  return typeof value === "string" && (CONFIG_SETTING_TYPES as string[]).includes(value);
}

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

/** Value accepted by a schema entry, or undefined when it must be ignored. */
export function coerceSettingValue(setting: ConfigSetting, value: unknown): ConfigValue | undefined {
  if (value === undefined || value === null) return undefined;
  switch (setting.type) {
    case "boolean":
      return value === true || value === "true";
    case "number": {
      const number = typeof value === "number" ? value : Number(value);
      return Number.isFinite(number) ? number : undefined;
    }
    case "color":
      return typeof value === "string" && /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined;
    case "select":
      return typeof value === "string" && setting.options?.some((option) => option.value === value)
        ? value
        : undefined;
    case "images": {
      if (!Array.isArray(value)) return undefined;
      return value
        .map((item) => sanitizeImageUrl(typeof item === "string" ? item : ""))
        .filter((item): item is string => Boolean(item))
        .slice(0, MAX_IMAGE_LIST);
    }
    default:
      return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? String(value).slice(0, MAX_CONFIG_TEXT)
        : undefined;
  }
}

/**
 * Defaults first, then every provided value that the schema accepts. Keys the
 * schema does not know are dropped, which is what keeps stored config small.
 */
export function resolveConfig(schema: Record<string, ConfigSetting> | undefined, values: unknown): ConfigValues {
  const resolved: ConfigValues = {};
  const entries = Object.entries(schema ?? {});
  // Copy array defaults so callers cannot mutate the schema or a cached package.
  for (const [key, setting] of entries) {
    resolved[key] = Array.isArray(setting.default) ? [...setting.default] : setting.default;
  }
  if (!values || typeof values !== "object" || Array.isArray(values)) return resolved;
  const input = values as Record<string, unknown>;
  for (const [key, setting] of entries) {
    const next = coerceSettingValue(setting, input[key]);
    if (next !== undefined) resolved[key] = next;
  }
  return resolved;
}

export interface ConfigSchemaResult {
  ok: boolean;
  schema: Record<string, ConfigSetting>;
  errors: string[];
}

/**
 * Validates a manifest-declared schema (theme package or plugin source). Wrong
 * entries are dropped instead of failing the whole install, unless nothing is
 * left usable, which means the author's intent was lost.
 */
export function validateConfigSchema(input: unknown): ConfigSchemaResult {
  const schema: Record<string, ConfigSetting> = {};
  const errors: string[] = [];
  if (input === undefined || input === null) return { ok: true, schema, errors };
  if (typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, schema, errors: ["settings 必须是对象。"] };
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_CONFIG_SETTINGS) {
    return { ok: false, schema, errors: [`settings 最多 ${MAX_CONFIG_SETTINGS} 项。`] };
  }
  for (const [key, raw] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_-]{0,39}$/.test(key)) {
      errors.push(`设置项名称无效：${key}`);
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`设置项 ${key} 必须是对象。`);
      continue;
    }
    const record = raw as Record<string, unknown>;
    if (!isConfigSettingType(record.type)) {
      errors.push(`设置项 ${key} 的类型无效。`);
      continue;
    }
    const type = record.type;
    const fallback = record.default;
    const validDefault =
      (type === "boolean" && typeof fallback === "boolean") ||
      (type === "number" && typeof fallback === "number" && Number.isFinite(fallback)) ||
      (["color", "text", "select"].includes(type) && typeof fallback === "string") ||
      (type === "images" && Array.isArray(fallback) && fallback.every((item) => typeof item === "string"));
    if (!validDefault) {
      errors.push(`设置项 ${key} 缺少与类型匹配的默认值。`);
      continue;
    }
    const setting: ConfigSetting = {
      type,
      default: (type === "images"
        ? (fallback as string[]).map((item) => sanitizeImageUrl(item)).filter(Boolean).slice(0, MAX_IMAGE_LIST)
        : fallback) as ConfigValue,
      label: typeof record.label === "string" ? record.label.slice(0, 60) : undefined,
      description: typeof record.description === "string" ? record.description.slice(0, 200) : undefined,
    };
    if (type === "select") {
      const options = Array.isArray(record.options) ? record.options : [];
      const normalized = options
        .filter(
          (option): option is { label?: unknown; value?: unknown } => !!option && typeof option === "object",
        )
        .map((option) => ({
          label: typeof option.label === "string" ? option.label.slice(0, 60) : String(option.value ?? ""),
          value: typeof option.value === "string" ? option.value.slice(0, 80) : "",
        }))
        .filter((option) => option.value);
      if (!normalized.length) {
        errors.push(`设置项 ${key} 是 select 但缺少 options。`);
        continue;
      }
      setting.options = normalized.slice(0, 20);
      if (!normalized.some((option) => option.value === setting.default)) {
        setting.default = normalized[0].value;
      }
    }
    schema[key] = setting;
  }
  return { ok: errors.length === 0, schema, errors };
}

/**
 * Fallback for plugins that declare no schema: keep the flat primitive config
 * the old JSON editor produced, but drop nesting and oversized values so the
 * derived admin form can always render it.
 */
export function sanitizeFlatConfig(input: unknown): ConfigValues {
  const output: ConfigValues = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return output;
  let count = 0;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (count >= 50) break;
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,39}$/.test(key)) continue;
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
      output[key] = value;
    } else if (typeof value === "string" && value.length <= 2000) {
      output[key] = value;
    }
    count += 1;
  }
  return output;
}
