#!/usr/bin/env node
/**
 * `npm run deploy` —— 面向大众的零配置部署入口。
 *
 * `wrangler.jsonc` 默认不写 D1 / KV 的 UUID：
 *   - 首次部署：加 `--x-provision --x-auto-create`，在用户自己的账号里自动创建
 *     D1 数据库、KV 命名空间、R2 存储桶；
 *   - 之后部署：wrangler 会继承 Worker 上已有的绑定，不会重复创建，
 *     也不会像过去那样被“部署覆盖”清空；
 *   - 已经手动填了 ID 的仓库：直接普通部署，行为与以前一致。
 *
 * 两个已知的 wrangler 行为在这里兜住：
 *   - KV 的自动创建不幂等（不会按名字认领已有命名空间，重复创建报 10014），
 *     所以先按标题查一遍，查到就把 id 注入临时配置；
 *   - R2 是可选能力，账号没开通时部署前自动跳过 STORAGE。
 *
 * 环境变量：
 *   KV_NAME       指定 KV 命名空间标题（默认按 wrangler 规则 `<Worker 名>-cache`）；
 *                 设了就按该名字创建/复用，例如 KV_NAME=edgepress
 *   R2_MODE       auto（默认）| keep（强制保留 STORAGE）| skip（强制不绑定）
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindingStatus, readConfig } from "./lib/config.mjs";

const GENERATED_CONFIG = "wrangler.deploy.jsonc";
const passthrough = process.argv.slice(2);
const dryRun = passthrough.includes("--dry-run");
const r2Mode = (process.env.R2_MODE ?? "auto").toLowerCase();
const kvNameEnv = process.env.KV_NAME?.trim() || "";

function wranglerBin() {
  const local = resolve("node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
  return existsSync(local) ? { cmd: local, prefix: [] } : { cmd: "npx", prefix: ["--yes", "wrangler"] };
}

function spawnWrangler(args, { inherit = false } = {}) {
  const { cmd, prefix } = wranglerBin();
  const result = spawnSync(cmd, [...prefix, ...args], {
    stdio: inherit ? ["inherit", "inherit", "pipe"] : ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: process.env,
  });
  if (result.error) throw new Error(`无法执行 wrangler：${result.error.message}`);
  const stderr = result.stderr ?? "";
  if (inherit && stderr) process.stderr.write(stderr);
  return { code: result.status ?? 1, stdout: result.stdout ?? "", stderr };
}

/** 取输出里的第一个 JSON 数组（wrangler 的 kv 命令会混着日志和 JSON）。 */
function parseJsonArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const value = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function firstLine(text) {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("🪵") && !line.startsWith("If you think")) ?? "未知原因"
  );
}

/** 账号是否不能用 R2；未登录/网络抖动按“可用”处理，避免误删正在工作的绑定。 */
function probeR2() {
  try {
    const result = spawnWrangler(["r2", "bucket", "list"]);
    if (result.code === 0) return null;
    if (/not authenticated|wrangler login|temporary account/i.test(result.stderr)) return null;
    if (/403|forbidden|unauthori[sz]ed|not enabled|permission|subscription|10000/i.test(result.stderr)) {
      return firstLine(result.stderr);
    }
    return null;
  } catch {
    return null;
  }
}

let config;
let status;
try {
  config = readConfig();
  status = bindingStatus(config);
} catch (error) {
  console.error(`✖ 无法读取 wrangler.jsonc：${error.message}`);
  process.exit(1);
}

/** 部署用的配置：默认等同 wrangler.jsonc，需要时写一份改动版。 */
const deployConfig = structuredClone(config);
let wroteGenerated = false;
function persistGenerated() {
  if (wroteGenerated) return;
  writeFileSync(GENERATED_CONFIG, `${JSON.stringify(deployConfig, null, 2)}\n`);
  wroteGenerated = true;
}

if (existsSync(GENERATED_CONFIG)) rmSync(GENERATED_CONFIG);

/**
 * KV 的 id 为空时，按标题查找已有命名空间并注入 id。
 * 返回 true 表示这次注入成功（可以重试部署）。
 */
function adoptKvNamespace() {
  const kv = deployConfig.kv_namespaces?.[0];
  if (!kv || kv.id) return false;
  const title = kvNameEnv || `${config.name}-cache`;

  let list = parseJsonArray(spawnWrangler(["kv", "namespace", "list"]).stdout);
  let hit = list?.find((entry) => entry?.title === title);

  // 只有显式指定了 KV_NAME 才代为创建，避免改变默认零配置行为。
  if (!hit && kvNameEnv) {
    const created = spawnWrangler(["kv", "namespace", "create", title]);
    if (created.code === 0) {
      list = parseJsonArray(spawnWrangler(["kv", "namespace", "list"]).stdout);
      hit = list?.find((entry) => entry?.title === title);
    }
  }

  if (!hit?.id) return false;
  kv.id = hit.id;
  persistGenerated();
  console.log(`· 复用已有 KV 命名空间 “${title}” (${hit.id.slice(0, 8)}…)，不再重复创建`);
  return true;
}

if (!dryRun) {
  adoptKvNamespace();

  if (deployConfig.r2_buckets?.length) {
    if (r2Mode === "skip") {
      console.log("· R2_MODE=skip：本次部署不绑定 STORAGE");
      delete deployConfig.r2_buckets;
      persistGenerated();
    } else if (r2Mode !== "keep") {
      const reason = probeR2();
      if (reason) {
        console.log(`· 当前账号不可用 R2（${reason}）`);
        console.log("  本次部署跳过 STORAGE：媒体库不可用，文章、评论、主题、插件等其余功能正常。");
        console.log("  开通 R2 后重新部署即可启用媒体库；如需强制保留可设 R2_MODE=keep。");
        delete deployConfig.r2_buckets;
        persistGenerated();
      }
    }
  }
}

function deploy(extra) {
  const configArgs = wroteGenerated ? ["--config", GENERATED_CONFIG] : [];
  return spawnWrangler(["deploy", ...configArgs, ...extra, ...passthrough], { inherit: true });
}

const provisioningArgs = status.needsProvisioning ? ["--x-provision", "--x-auto-create"] : [];
if (status.needsProvisioning) console.log("· 绑定中没有固定 ID，使用自动创建/复用模式部署");

let result = deploy(provisioningArgs);

// KV 撞名（10014）：说明账号里已有同名命名空间，认领后重试一次。
if (result.code !== 0 && /10014|already exists/i.test(result.stderr) && !deployConfig.kv_namespaces?.[0]?.id) {
  if (adoptKvNamespace()) {
    console.log("· 已认领现有 KV 命名空间，重试部署");
    result = deploy(provisioningArgs);
  }
}

if (result.code === 0) process.exit(0);

if (/unknown argument|unknown option|unexpected argument|x-provision|x-auto-create/i.test(result.stderr)) {
  console.log("· 当前 wrangler 不支持自动创建参数，退回普通部署");
  const fallback = deploy([]);
  if (fallback.code === 0) process.exit(0);
  explainMissingIds();
  process.exit(fallback.code);
}

process.exit(result.code);

function explainMissingIds() {
  console.error("");
  console.error("✖ 部署失败：绑定的创建/继承没有完成。");
  console.error("  1. 升级 wrangler：npm install -D wrangler@latest（需要 ≥ 4.169）");
  console.error("  2. 或手动创建资源并写进 wrangler.jsonc：");
  console.error("     - d1_databases[0].database_id ← 控制台 Workers & Pages → D1 → Database ID");
  console.error("     - kv_namespaces[0].id        ← 控制台 Workers & Pages → KV → ID");
  console.error("     详见 docs/CLOUDFLARE-BINDINGS.md");
}
