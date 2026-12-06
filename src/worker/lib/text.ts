export function slugify(input: string): string {
  const base = input
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^\p{Letter}\p{Number}-]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return base.slice(0, 96) || `entry-${Date.now().toString(36)}`;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function excerptFromMarkdown(markdown: string, length = 180): string {
  const plain = stripHtml(
    markdown
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/[*_~`>|-]/g, " "),
  );
  return plain.length > length ? `${plain.slice(0, length).trimEnd()}…` : plain;
}

/**
 * Reading time for plain text (no Markdown/HTML). Callers that already produced
 * the plain text reuse it instead of scanning the document a second time.
 */
export function readingTimeFromText(plain: string): number {
  const cjk = (plain.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = plain.replace(/[\u4e00-\u9fff]/g, " ").split(/\s+/).filter(Boolean).length;
  const minutes = Math.ceil(cjk / 400 + words / 220);
  return Math.max(1, minutes);
}

/** Kept for callers that only have Markdown at hand. */
export function readingTime(markdown: string): number {
  return readingTimeFromText(stripHtml(markdown));
}

/**
 * Kinds of paths that vulnerability scanners request in bulk (/wp-login.php,
 * /.env, /backup.zip, ...). Public routes use this to answer 404 without a
 * database lookup: every skipped query is a saved D1 row read and CPU budget.
 */
const PROBE_EXTENSIONS =
  /\.(php\d?|phtml|asp|aspx|jsp|jspx|cgi|pl|py|rb|sh|env|git|svn|hg|sql|db|sqlite|bak|backup|old|orig|save|swp|tmp|zip|tar|tgz|gz|bz2|rar|7z|ini|conf|cfg|yml|yaml|json|xml|txt|log|md|lock|ds_store)$/i;

export function isProbePath(segment: string): boolean {
  if (!segment) return true;
  if (segment.length > 120) return true;
  if (segment.startsWith(".") || segment.includes("..")) return true;
  // Control characters and path separators can only come from an attack.
  if (/[\u0000-\u001f\\/]/.test(segment)) return true;
  return PROBE_EXTENSIONS.test(segment);
}

/**
 * Escapes LIKE wildcards so a search for "100%" does not match everything.
 * Pair with `LIKE ? ESCAPE '\'` in the query.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function uniqueSlug(slug: string, existing: string[]): string {
  if (!existing.includes(slug)) return slug;
  let index = 2;
  while (existing.includes(`${slug}-${index}`)) index += 1;
  return `${slug}-${index}`;
}
