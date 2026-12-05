import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const directory = process.argv[2];
if (!directory) {
  console.error("Usage: node scripts/bundle-theme.mjs themes/default > theme-bundle.json");
  process.exit(1);
}

const root = resolve(process.cwd(), directory);
const manifestPath = join(root, "theme.json");

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
} catch (error) {
  console.error(`Cannot read ${manifestPath}: ${error.message}`);
  process.exit(1);
}

const SKIP = new Set(["theme.json", "README.md", ".DS_Store"]);
const files = {};
let total = 0;

function walk(current) {
  for (const entry of readdirSync(current)) {
    if (SKIP.has(entry)) continue;
    const full = join(current, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full);
      continue;
    }
    const key = relative(root, full).split("\\").join("/");
    const content = readFileSync(full, "utf8");
    files[key] = content;
    total += content.length;
  }
}

walk(root);

if (total > 600_000) {
  console.error(`Theme exceeds 600KB (${total} bytes).`);
  process.exit(1);
}

for (const [key, path] of Object.entries(manifest.templates ?? {})) {
  if (!files[path]) {
    console.error(`Template "${key}" points to missing file "${path}".`);
    process.exit(1);
  }
}

const bundle = { ...manifest, files };
process.stdout.write(`${JSON.stringify(bundle, null, 2)}\n`);
console.error(
  `Bundled ${Object.keys(files).length} files, ${(total / 1024).toFixed(1)} KB, theme "${manifest.id}".`,
);
