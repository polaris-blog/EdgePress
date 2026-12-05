import { Pagination } from "@cloudflare/kumo";

export function PaginationBar({
  page,
  perPage,
  total,
  onPage,
}: {
  page: number;
  perPage: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= perPage) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-kumo-line px-4 py-3">
      <p className="text-xs text-kumo-subtle">
        共 {total} 条 · 第 {page} / {Math.max(1, Math.ceil(total / perPage))} 页
      </p>
      <Pagination page={page} perPage={perPage} totalCount={total} setPage={onPage} controls="simple" />
    </div>
  );
}
