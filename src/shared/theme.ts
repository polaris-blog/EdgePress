import type { ConfigSetting, ConfigSettingType, ConfigValues } from "./config";

/** Theme settings share the schema used by plugin settings (`shared/config.ts`). */
export type ThemeSettingType = ConfigSettingType;
export type ThemeSetting = ConfigSetting;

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
  defaults: ConfigValues;
  /** Maps a color setting key to a CSS custom property, e.g. { primaryColor: "--ep-orange" }. */
  cssVarMap?: Record<string, string>;
  capabilities?: string[];
}

export interface ThemePackage extends ThemeManifest {}

export type ThemeConfig = ConfigValues;
