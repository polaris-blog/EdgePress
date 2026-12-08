/**
 * Intl formatters are expensive to construct and are used once per table cell,
 * so they are created lazily once for the lifetime of the page instead of per
 * call (a 20-row table used to build ~40 formatters).
 */
let dateFormatter: Intl.DateTimeFormat | null = null;
let dateTimeFormatter: Intl.DateTimeFormat | null = null;
let numberFormatter: Intl.NumberFormat | null = null;

function dateFormat(): Intl.DateTimeFormat {
  return (dateFormatter ??= new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }));
}

function dateTimeFormat(): Intl.DateTimeFormat {
  return (dateTimeFormatter ??= new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }));
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateFormat().format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return dateTimeFormat().format(date);
}

export function relativeTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value).getTime();
  if (Number.isNaN(date)) return "—";
  const diff = Date.now() - date;
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} 天前`;
  return formatDate(value);
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export function formatNumber(value: number): string {
  return (numberFormatter ??= new Intl.NumberFormat("zh-CN")).format(value ?? 0);
}

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  administrator: "Administrator",
  editor: "Editor",
  author: "Author",
  contributor: "Contributor",
};

export const STATUS_LABELS: Record<string, string> = {
  published: "已发布",
  draft: "草稿",
  scheduled: "定时发布",
  trash: "回收站",
  pending: "待审核",
  approved: "已通过",
  spam: "垃圾评论",
  active: "正常",
  suspended: "已停用",
  enabled: "已启用",
  disabled: "已停用",
};
