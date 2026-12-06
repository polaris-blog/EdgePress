/**
 * Pagination normalisation shared by every list query.
 *
 * `LIMIT ? OFFSET ?` only accepts integers: a fractional page (`?page=1.1`)
 * produces a fractional offset and D1 rejects the statement with a 500. The
 * same applies to huge page numbers, which only inflate the offset without
 * returning rows, so both are clamped here instead of at each call site.
 */
export const MAX_PAGE = 10_000;

export function normalizePage(value: unknown, max: number = MAX_PAGE): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.min(max, Math.max(1, Math.trunc(num)));
}

/** OFFSET for a 1-based page; always an integer so D1 never rejects the query. */
export function pageOffset(page: number, perPage: number): number {
  return (normalizePage(page) - 1) * Math.max(1, Math.trunc(perPage));
}
