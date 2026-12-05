export type ThemeSettingType = "color" | "boolean" | "text" | "number" | "select";

export interface ThemeSetting {
  type: ThemeSettingType;
  label?: string;
  default: string | number | boolean;
  description?: string;
  options?: { label: string; value: string }[];
}

export const THEME_TEMPLATE_KEYS = [
  "index",
  "post",
  "page",
  "archive",
  "category",
  "tag",
  "search",
  "categories",
  "tags",
  "404",
] as const;

export type ThemeTemplateKey = (typeof THEME_TEMPLATE_KEYS)[number];

export interface ThemeManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  homepage?: string;
  minVersion: string;
  /** Logical template name -> path inside `files`. */
  templates: Record<string, string>;
  /** Virtual filesystem of the theme (templates + assets). */
  files: Record<string, string>;
  settings: Record<string, ThemeSetting>;
  defaults: Record<string, string | number | boolean>;
  /** Maps a color setting key to a CSS custom property, e.g. { primaryColor: "--ep-orange" }. */
  cssVarMap?: Record<string, string>;
  capabilities?: string[];
}

export interface ThemePackage extends ThemeManifest {}

export interface ThemeConfig {
  [key: string]: string | number | boolean;
}
