export class ApiError extends Error {
  status: number;
  details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function readCsrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)ep_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  form?: FormData;
  /** Raw text body (SQL backups); sent as text/plain instead of JSON. */
  raw?: string;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? (options.body || options.form || options.raw !== undefined ? "POST" : "GET");
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["x-csrf-token"] = readCsrfToken();
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.raw !== undefined) {
    headers["content-type"] = "text/plain; charset=utf-8";
    body = options.raw;
  } else if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body,
    credentials: "same-origin",
    redirect: "follow",
  });
  type Envelope = { ok?: boolean; data?: T; error?: string; details?: unknown };
  let payload: Envelope | null = null;
  try {
    payload = (await response.json()) as Envelope;
  } catch {
    payload = null;
  }
  if (response.status === 401) {
    unauthorizedHandler?.();
    throw new ApiError(payload?.error ?? "登录已过期，请重新登录。", 401);
  }
  if (!response.ok || !payload || payload.ok === false) {
    throw new ApiError(payload?.error ?? `请求失败（HTTP ${response.status}）`, response.status, payload?.details);
  }
  return payload.data as T;
}

async function downloadFile(path: string, filename: string): Promise<void> {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: { "x-csrf-token": readCsrfToken() },
  });
  if (!response.ok) throw new ApiError("导出失败", response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function downloadBackup(): Promise<void> {
  await downloadFile(
    "/api/admin/settings/export",
    `edgepress-backup-${new Date().toISOString().slice(0, 10)}.json`,
  );
}

export async function downloadSqlBackup(): Promise<void> {
  await downloadFile(
    "/api/admin/settings/export-sql",
    `edgepress-backup-${new Date().toISOString().slice(0, 10)}.sql`,
  );
}
