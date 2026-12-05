import { readFileSync } from "node:fs";

/**
 * Removes line and block comments from a JSONC document while leaving the
 * contents of strings untouched (URLs contain "//").
 */
export function stripJsonComments(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === "\n") {
        inLine = false;
        out += ch;
      }
      continue;
    }
    if (inBlock) {
      if (ch === "*" && next === "/") {
        inBlock = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLine = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlock = true;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out;
}

export const PLACEHOLDER_D1 = "00000000-0000-0000-0000-000000000000";
export const PLACEHOLDER_KV = "0".repeat(32);

export function readConfig(path = "wrangler.jsonc") {
  return JSON.parse(stripJsonComments(readFileSync(path, "utf8")));
}

/**
 * 三个绑定的期望名称。应用只认这三个名字，写错会在运行时 500。
 */
export const EXPECTED_BINDINGS = { d1: "DB", kv: "CACHE", r2: "STORAGE" };

/**
 * 返回结构与是否还需要 Cloudflare 侧自动创建资源。
 * id 为空（未填写或仍是占位符）时由 `wrangler deploy --x-provision` 创建/复用。
 */
export function bindingStatus(config) {
  const d1 = config.d1_databases?.[0];
  const kv = config.kv_namespaces?.[0];
  const r2 = config.r2_buckets?.[0];

  const d1HasId = Boolean(d1?.database_id) && d1.database_id !== PLACEHOLDER_D1;
  const kvHasId = Boolean(kv?.id) && kv.id !== PLACEHOLDER_KV;

  return {
    d1: {
      binding: d1?.binding,
      name: d1?.database_name,
      id: d1HasId ? d1.database_id : null,
    },
    kv: {
      binding: kv?.binding,
      id: kvHasId ? kv.id : null,
    },
    r2: {
      binding: r2?.binding,
      name: r2?.bucket_name,
    },
    /** 只要有一项没有固定 ID，就需要部署时自动创建/继承。 */
    needsProvisioning: !d1HasId || !kvHasId,
    /** 应用必需 D1，缺了它站点根本起不来。 */
    missingD1: !d1,
  };
}
