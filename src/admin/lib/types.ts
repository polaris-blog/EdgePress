export type Role = "super_admin" | "administrator" | "editor" | "author" | "contributor";

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  display_name: string;
  role: Role;
  avatar_url: string;
  status?: string;
  last_login_at?: string | null;
  created_at?: string;
}

export interface Category {
  id: number;
  name: string;
  slug: string;
  description: string;
  parent_id: number | null;
  sort_order?: number;
  post_count?: number;
}

export interface Tag {
  id: number;
  name: string;
  slug: string;
  description: string;
  post_count?: number;
}

export interface PostTag {
  id: number;
  name: string;
  slug: string;
}

export interface Post {
  id: number;
  type: "post" | "page";
  title: string;
  slug: string;
  content_md: string;
  content_html: string;
  excerpt: string;
  cover_image: string;
  status: "draft" | "published" | "scheduled" | "trash";
  author_id: number | null;
  author_name?: string;
  category_id: number | null;
  category_name?: string | null;
  tags: PostTag[];
  featured: number;
  allow_comments: number;
  views: number;
  reading_time: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  canonical_url: string;
  og_image: string;
  template: string;
  /** Public URL computed by the backend from the permalink pattern. */
  url?: string;
  toc?: { id: string; text: string; level: number }[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export interface Comment {
  id: number;
  post_id: number;
  parent_id: number | null;
  author_name: string;
  author_email: string;
  author_url: string;
  content: string;
  is_admin: number;
  status: "pending" | "approved" | "spam";
  created_at: string;
  post_title?: string;
  post_slug?: string;
}

export interface MediaItem {
  id: number;
  storage_key: string;
  filename: string;
  mime_type: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  created_at: string;
  url: string;
}

export interface ThemeInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  status: "active" | "inactive";
  settings: Record<string, ThemeSetting>;
  defaults: Record<string, ConfigValue>;
  config: Record<string, ConfigValue>;
  templateKeys: string[];
  filesCount: number;
  updated_at: string;
}

export type ConfigValue = string | number | boolean | string[];

export interface ThemeSetting {
  type: "color" | "boolean" | "text" | "number" | "select" | "images";
  label?: string;
  default: ConfigValue;
  description?: string;
  options?: { label: string; value: string }[];
}

export interface PluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  status: "enabled" | "disabled";
  entry: string;
  lastError: string;
  installedAt: string;
  updatedAt: string;
  config: Record<string, unknown>;
  sourceLength: number;
  source?: string;
  manifest: {
    id: string;
    permissions: string[];
    hooks: string[];
    filters?: string[];
    minVersion: string;
    settings?: Record<string, ThemeSetting>;
    defaults?: Record<string, ConfigValue>;
  } | null;
}

export interface PluginLog {
  id: number;
  plugin_id: string;
  level: string;
  message: string;
  created_at: string;
}

export interface AuditLog {
  id: number;
  action: string;
  target_type: string;
  target_id: string;
  detail: string;
  ip: string;
  created_at: string;
  user_name: string | null;
}

export interface DashboardData {
  stats: {
    posts: number;
    pages: number;
    published: number;
    drafts: number;
    comments: number;
    pendingComments: number;
    approvedComments: number;
    views: number;
    todayViews: number;
    media: number;
    mediaBytes: number;
    plugins: { total: number; enabled: number; errors: number };
  };
  series: { date: string; views: number }[];
  topPages: { path: string; views: number }[];
  recentPosts: Post[];
  pendingComments: Comment[];
  system: {
    database: { ok: boolean; latencyMs: number; error: string };
    kv: boolean;
    r2: boolean;
    pluginRuntime: boolean;
    theme: { id: string; name: string; version: string };
    migrations: { applied: number; pending: number; latest: string | null };
    version: string;
    environment: string;
  };
  auditLogs: AuditLog[];
}

export interface SystemData {
  version: string;
  environment: string;
  bindings: {
    database: { bound: boolean; ok: boolean; latencyMs: number; error: string };
    kv: { bound: boolean; ok: boolean };
    r2: { bound: boolean; ok: boolean };
    pluginRuntime: { available: boolean; engine: string };
  };
  migrations: {
    schemaExists: boolean;
    applied: { id: string; name: string; applied_at: string }[];
    pending: string[];
    error?: string;
  };
  theme: { id: string; name: string; version: string };
  content: {
    posts: number;
    pages: number;
    published: number;
    drafts: number;
    comments: { total: number; pending: number; approved: number; spam: number };
    media: { total: number; bytes: number };
  };
  plugins: { total: number; enabled: number; errors: number };
  pluginLogs: PluginLog[];
  auditLogs: AuditLog[];
  deployment: { note: string; gitIntegration: string };
}

export interface SiteSettings {
  site_initialized: boolean;
  site_title: string;
  site_description: string;
  site_url: string;
  site_footer_text: string;
  timezone: string;
  language: string;
  posts_per_page: number;
  active_theme: string;
  comments_enabled: boolean;
  comments_require_approval: boolean;
  seo_title_suffix: string;
  seo_default_description: string;
  seo_keywords: string;
  og_image: string;
  site_favicon: string;
  stats_enabled: boolean;
  cache_enabled: boolean;
  menu_json: { label: string; url: string }[];
  permalink_pattern: string;
  content_version: string;
}

export interface SettingMeta {
  key: keyof SiteSettings;
  label: string;
  group: "general" | "reading" | "comments" | "seo" | "cache";
  type: "text" | "textarea" | "number" | "boolean" | "json" | "image";
  hint?: string;
}

export interface SetupStatus {
  initialized: boolean;
  schema: {
    schemaExists: boolean;
    applied: { id: string; name: string; applied_at: string }[];
    pending: string[];
    error?: string;
  };
  database: { ok: boolean; latencyMs: number; error?: string };
  kv: { bound: boolean };
  r2: { bound: boolean };
  pluginRuntime: { engine: string; available: boolean };
  adminCount: number;
  siteUrl: string;
  edgepressVersion: string;
}

export interface MeResponse {
  initialized: boolean;
  user: AdminUser | null;
  csrfToken: string | null;
  version: string;
  capabilities: { kv: boolean; r2: boolean };
}
