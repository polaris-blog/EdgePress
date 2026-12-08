export type Role = "super_admin" | "administrator" | "editor" | "author" | "contributor";

export const ROLES: { value: Role; label: string }[] = [
  { value: "super_admin", label: "Super Admin" },
  { value: "administrator", label: "Administrator" },
  { value: "editor", label: "Editor" },
  { value: "author", label: "Author" },
  { value: "contributor", label: "Contributor" },
];

export type PostStatus = "draft" | "published" | "scheduled" | "trash";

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
  /** Browser tab icon / theme header mark. Empty falls back to /favicon.svg. */
  site_favicon: string;
  /** Records page views / article views. Off saves one D1 write per view. */
  stats_enabled: boolean;
  cache_enabled: boolean;
  menu_json: MenuItem[];
  permalink_pattern: string;
  content_version: string;
}

export interface MenuItem {
  label: string;
  url: string;
}

export interface PostSummary {
  id: number;
  type: "post" | "page";
  title: string;
  slug: string;
  excerpt: string;
  cover_image: string;
  status: PostStatus;
  featured: number;
  views: number;
  reading_time: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  author_name?: string;
  category_name?: string | null;
  category_slug?: string | null;
  tags?: { id: number; name: string; slug: string }[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export interface ApiOk<T> {
  ok: true;
  data: T;
}

export interface ApiError {
  ok: false;
  error: string;
  details?: unknown;
}
