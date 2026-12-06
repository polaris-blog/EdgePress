#!/usr/bin/env node
/**
 * 构建期绑定自检（离线，不调用 Cloudflare API）。
 *
 * 设计目标是「开箱即用」：`wrangler.jsonc` 里只写绑定名与资源名，
 * 不写 UUID —— 首次部署由 `wrangler deploy --x-provision` 在用户账号里
 * 自动创建 D1 / KV / R2，之后的部署会继承 Worker 现有的绑定，不会重复创建。
 *
 * 因此这里只拦截“名字写错”这类必然导致运行时报错的问题；
 * 缺少 ID 是正常状态，只做说明。
 */
import { bindingStatus, EXPECTED_BINDINGS, readConfig } from "./lib/config.mjs";

let status;
let config;
try {
  config = readConfig();
  status = bindingStatus(config);
} catch (error) {
  console.error(`✖ 无法读取 wrangler.jsonc：${error.message}`);
  process.exit(1);
}

const errors = [];
const lines = [];

if (status.missingD1) {
  errors.push("缺少 d1_databases 配置：站点无法连接数据库。");
} else {
  if (status.d1.binding !== EXPECTED_BINDINGS.d1) {
    errors.push(`d1_databases[0].binding 应为 "${EXPECTED_BINDINGS.d1}"，当前是 "${status.d1.binding}"。`);
  }
  if (!status.d1.name && !status.d1.id) {
    errors.push("d1_databases[0] 需要 database_name（自动创建时用）或 database_id（固定已有库）。");
  }
  lines.push(
    `  D1  ${status.d1.binding}  ${status.d1.id ? `固定 ${status.d1.id.slice(0, 8)}…` : `自动创建/复用 “${status.d1.name}”`}`,
  );
}

if (!status.kv) {
  lines.push("  KV  （未配置，设置与主题走 isolate 内存缓存）");
} else if (status.kv.binding !== EXPECTED_BINDINGS.kv) {
  errors.push(`kv_namespaces[0].binding 应为 "${EXPECTED_BINDINGS.kv}"，当前是 "${status.kv.binding}"。`);
} else {
  lines.push(`  KV  ${status.kv.binding}  ${status.kv.id ? `固定 ${status.kv.id.slice(0, 8)}…` : "自动创建/复用"}`);
}

if (!status.r2) {
  lines.push("  R2  （未配置，媒体库不可用）");
} else if (status.r2.binding !== EXPECTED_BINDINGS.r2) {
  errors.push(`r2_buckets[0].binding 应为 "${EXPECTED_BINDINGS.r2}"，当前是 "${status.r2.binding}"。`);
} else {
  lines.push(
    `  R2  ${status.r2.binding}  ${status.r2.name ? `自动创建/复用 “${status.r2.name}”` : "按 Worker 名称自动命名"}`,
  );
}

if (errors.length) {
  console.error("✖ wrangler.jsonc 绑定配置有问题：");
  for (const line of errors) console.error(`  - ${line}`);
  process.exit(1);
}

console.log("✔ 绑定配置检查通过");
console.log(lines.join("\n"));
if (status.needsProvisioning) {
  console.log(
    "  · 未填写 ID 的绑定会在首次部署时自动创建，之后每次部署自动复用（继承 Worker 现有绑定）。",
  );
  console.log("  · 如果账号里已经有同名资源，会直接复用；想指定已有资源就填 database_id / id。");
}
const iterations = config.vars?.PBKDF2_ITERATIONS;
if (iterations === undefined) {
  console.log("  · PBKDF2_ITERATIONS 未设置：默认 10000（适配免费计划），Paid 计划建议 150000。");
} else if (Number(iterations) >= 100_000) {
  console.log(
    `  · PBKDF2_ITERATIONS=${iterations}：约 60ms+ 原生 CPU，免费计划（10ms/请求）会登录超限；仅 Paid 计划可用。`,
  );
} else {
  console.log(`  · PBKDF2_ITERATIONS=${iterations}：适配免费计划 CPU 配额。`);
}
