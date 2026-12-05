/**
 * Whitelists for content hooks. A `before*` plugin may return an object of
 * fields to override, but only these keys are read, and every value is length
 * checked again so a plugin cannot bypass the admin route's zod schema.
 */

export type PostPatchFields = Partial<{
  title: string;
  slug: string;
  excerpt: string;
  content_md: string;
  seo_title: string;
  seo_description: string;
  seo_keywords: string;
  canonical_url: string;
  og_image: string;
  cover_image: string;
  tags: string[];
}>;

export type CommentPatchFields = Partial<{
  status: "approved" | "pending" | "spam";
  content: string;
  author_name: string;
}>;

export interface PatchResult<T> {
  fields: T;
  applied: string[];
  ignored: string[];
}

function takeString(
  source: Record<string, unknown>,
  key: string,
  max: number,
  applied: string[],
  ignored: string[],
): string | undefined {
  if (!(key in source)) return undefined;
  const value = source[key];
  if (typeof value !== "string") {
    ignored.push(key);
    return undefined;
  }
  const text = value.trim();
  if (!text || text.length > max) {
    ignored.push(key);
    return undefined;
  }
  applied.push(key);
  return text;
}

export function applyPostPatch(patch: unknown): PatchResult<PostPatchFields> {
  const fields: PostPatchFields = {};
  const applied: string[] = [];
  const ignored: string[] = [];
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { fields, applied, ignored };
  const source = patch as Record<string, unknown>;

  const title = takeString(source, "title", 200, applied, ignored);
  if (title) fields.title = title;
  const slug = takeString(source, "slug", 120, applied, ignored);
  if (slug) fields.slug = slug;
  const excerpt = takeString(source, "excerpt", 600, applied, ignored);
  if (excerpt !== undefined) fields.excerpt = excerpt;
  const content = takeString(source, "content_md", 400_000, applied, ignored);
  if (content !== undefined) fields.content_md = content;
  const seoTitle = takeString(source, "seo_title", 200, applied, ignored);
  if (seoTitle !== undefined) fields.seo_title = seoTitle;
  const seoDescription = takeString(source, "seo_description", 400, applied, ignored);
  if (seoDescription !== undefined) fields.seo_description = seoDescription;
  const seoKeywords = takeString(source, "seo_keywords", 300, applied, ignored);
  if (seoKeywords !== undefined) fields.seo_keywords = seoKeywords;
  const canonical = takeString(source, "canonical_url", 500, applied, ignored);
  if (canonical !== undefined) fields.canonical_url = canonical;
  const ogImage = takeString(source, "og_image", 500, applied, ignored);
  if (ogImage !== undefined) fields.og_image = ogImage;
  const coverImage = takeString(source, "cover_image", 600, applied, ignored);
  if (coverImage !== undefined) fields.cover_image = coverImage;

  if ("tags" in source) {
    const tags = source.tags;
    if (
      Array.isArray(tags) &&
      tags.length <= 20 &&
      tags.every((tag) => typeof tag === "string" && tag.trim().length > 0 && tag.trim().length <= 40)
    ) {
      fields.tags = [...new Set(tags.map((tag) => (tag as string).trim()))];
      applied.push("tags");
    } else {
      ignored.push("tags");
    }
  }

  return { fields, applied, ignored };
}

export function applyCommentPatch(patch: unknown): PatchResult<CommentPatchFields> {
  const fields: CommentPatchFields = {};
  const applied: string[] = [];
  const ignored: string[] = [];
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { fields, applied, ignored };
  const source = patch as Record<string, unknown>;

  if ("status" in source) {
    const status = source.status;
    if (status === "approved" || status === "pending" || status === "spam") {
      fields.status = status;
      applied.push("status");
    } else {
      ignored.push("status");
    }
  }
  const content = takeString(source, "content", 5000, applied, ignored);
  if (content !== undefined) fields.content = content;
  const authorName = takeString(source, "author_name", 80, applied, ignored);
  if (authorName !== undefined) fields.author_name = authorName;

  return { fields, applied, ignored };
}
