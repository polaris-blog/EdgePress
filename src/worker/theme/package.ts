import { readZipArchive } from "../lib/zip";

const MANIFEST_FILE = "theme.json";

/** Editor/OS noise that archivers happily add to every ZIP. */
const IGNORED_PATTERNS = [/^__MACOSX\//i, /(^|\/)\.DS_Store$/i, /(^|\/)\._[^/]+$/i, /(^|\/)Thumbs\.db$/i];

export interface ThemeZipResult {
  manifest: Record<string, unknown>;
  files: Record<string, string>;
}

/**
 * Turns an uploaded `.zip` into the same shape as the legacy JSON bundle:
 * `theme.json` fields merged with a virtual filesystem of text files.
 *
 * A ZIP created by "compress this folder" wraps everything in a single
 * directory; that prefix is stripped so both layouts install identically.
 */
export async function readThemeZip(input: ArrayBuffer): Promise<ThemeZipResult> {
  const entries = await readZipArchive(input);
  const archive = new Map<string, Uint8Array>();
  for (const entry of entries) {
    const path = normalizePath(entry.name);
    if (!path || IGNORED_PATTERNS.some((pattern) => pattern.test(path))) continue;
    archive.set(path, entry.data);
  }

  const manifestPath = findManifestPath([...archive.keys()]);
  const prefix = manifestPath === MANIFEST_FILE ? "" : manifestPath.slice(0, manifestPath.lastIndexOf("/") + 1);

  const files: Record<string, string> = {};
  for (const [path, data] of archive) {
    if (path === manifestPath) continue;
    if (prefix && !path.startsWith(prefix)) continue;
    const relativePath = prefix ? path.slice(prefix.length) : path;
    if (!relativePath || relativePath === MANIFEST_FILE) continue;
    files[relativePath] = decodeText(data, relativePath);
  }

  return { manifest: parseManifest(archive.get(manifestPath)!), files };
}

function normalizePath(raw: string): string {
  const path = raw.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+$/, "");
  if (!path) return "";
  if (path.startsWith("/") || path.split("/").some((part) => part === "" || part === "..")) {
    throw new Error(`主题包包含非法文件路径：${raw}`);
  }
  return path;
}

function findManifestPath(paths: string[]): string {
  if (paths.includes(MANIFEST_FILE)) return MANIFEST_FILE;
  const nested = paths.filter((path) => path.split("/").length === 2 && path.endsWith(`/${MANIFEST_FILE}`));
  if (nested.length === 1) return nested[0];
  if (nested.length > 1) throw new Error(`主题包包含多个 ${MANIFEST_FILE}，请只打包一个主题目录。`);
  throw new Error(`主题包缺少 ${MANIFEST_FILE}（请把主题目录内容放在 ZIP 根目录，或打包单个主题目录）。`);
}

function parseManifest(bytes: Uint8Array): Record<string, unknown> {
  const text = decodeText(bytes, MANIFEST_FILE);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`${MANIFEST_FILE} 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${MANIFEST_FILE} 必须是 JSON 对象。`);
  }
  return parsed as Record<string, unknown>;
}

function decodeText(bytes: Uint8Array, path: string): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`主题文件 ${path} 不是 UTF-8 文本；主题包目前只支持文本文件（模板、CSS、JS、JSON）。`);
  }
}
