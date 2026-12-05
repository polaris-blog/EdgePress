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
 * R2 是可选能力：没有开通 R2 的账号在部署前就会被跳过该绑定（一次成功），
 * 媒体库不可用，站点与其他功能完全正常；开通后重新部署即可恢复。
 * 需要强制控制时用环境变量 R2_MODE=keep|skip（默认 auto 自动判断）。
 *
 * 如果当前 wrangler 版本移除了实验性参数，会退回普通部署，并在失败时给出
 * “填写 ID”的可操作提示。
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { bindingStatus, readConfig } from "./lib/config.mjs";

const GENERATED_CONFIG = "wrangler.deploy.jsonc";
const passthrough = process.argv.slice(2);
const dryRun = passthrough.includes("--dry-run");
/** auto: 探测账号能力；keep: 始终保留 STORAGE；skip: 始终不绑定 STORAGE */
const r2Mode = (process.env.R2_MODE ?? "auto").toLowerCase();

function wranglerBin() {
  const local = resolve("node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");
  return existsSync(local) ? { cmd: local, prefix: [] } : { cmd: "npx", prefix: ["--yes", "wrangler"] };
}

function spawnWrangler(args) {
  const { cmd, prefix } = wranglerBin();
  const result = spawnSync(cmd, [...prefix, ...args], {
    stdio: ["inherit", "inherit", "pipe"],
    encoding: "utf8",
    env: process.env,
  });
  if (result.error) throw new Error(`无法执行 wrangler：${result.error.message}`);
  return { code: result.status ?? 1, stderr: result.stderr ?? "" };
}

function runWrangler(args) {
  const result = spawnWrangler(args);
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}

function firstLine(text) {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith("🪵") && !line.startsWith("If you think")) ?? "未知原因"
  );
}

/**
 * 账号是否不能用 R2。只认“权限/未开通”一类的错误：
 * 未登录、网络抖动都返回可用，让真正的部署错误暴露出来，避免误删正在工作的媒体绑定。
 */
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

if (existsSync(GENERATED_CONFIG)) rmSync(GENERATED_CONFIG);

/** 生成去掉 R2 的临时配置；只在 R2 不可用时使用。 */
function stripR2() {
  const { r2_buckets: _unused, ...rest } = config;
  writeFileSync(GENERATED_CONFIG, `${JSON.stringify(rest, null, 2)}\n`);
  return ["--config", GENERATED_CONFIG];
}

let configArgs = [];
if (config.r2_buckets?.length && !dryRun) {
  if (r2Mode === "skip") {
    console.log("· R2_MODE=skip：本次部署不绑定 STORAGE");
    configArgs = stripR2();
  } else if (r2Mode !== "keep") {
    const reason = probeR2();
    if (reason) {
      console.log(`· 当前账号不可用 R2（${reason}）`);
      console.log("  本次部署跳过 STORAGE：媒体库不可用，文章、评论、主题、插件等其余功能正常。");
      console.log("  开通 R2 后重新部署即可启用媒体库。");
      console.log("  如需强制保留可设 R2_MODE=keep。");
      configArgs = stripR2();
    }
  }
}

function deploy(extra) {
  return runWrangler(["deploy", ...configArgs, ...extra, ...passthrough]);
}

/** R2 相关的失败才降级，避免把真正的问题误判成“没有 R2”。 */
function looksLikeR2Failure(stderr) {
  return /r2_buckets|r2\s*bucket|bucket_name|STORAGE\b/i.test(stderr);
}

function explainMissingIds() {
  console.error("");
  console.error("✖ 部署失败：绑定的创建/继承没有完成。");
  console.error("  1. 升级 wrangler：npm install -D wrangler@latest（需要 ≥ 4.169）");
  console.error("  2. 或手动创建资源并写进 wrangler.jsonc：");
  console.error("     - d1_databases[0].database_id ← 控制台 Workers & Pages → D1 → Database ID");
  console.error("     - kv_namespaces[0].id        ← 控制台 Workers & Pages → KV → ID");
  console.error("     详见 docs/CLOUDFLARE-BINDINGS.md");
}

const provisioningArgs = status.needsProvisioning ? ["--x-provision", "--x-auto-create"] : [];
if (status.needsProvisioning) console.log("· 绑定中没有固定 ID，使用自动创建/复用模式部署");

let result = deploy(provisioningArgs);

// 兜底：R2 明明可用但创建/绑定失败时，仍然让部署成功。
if (
  result.code !== 0 &&
  config.r2_buckets?.length &&
  !configArgs.length &&
  r2Mode !== "skip" &&
  looksLikeR2Failure(result.stderr)
) {
  console.log("· 部署在 R2 阶段失败，去掉 STORAGE 绑定后重试");
  console.log("  媒体库将不可用，站点与其他功能不受影响。");
  configArgs = stripR2();
  result = deploy(provisioningArgs);
  if (result.code === 0) {
    console.log("✔ 已跳过 STORAGE 完成部署；开通 R2 后重新部署即可启用媒体库。");
    process.exit(0);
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
