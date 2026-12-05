import { cpSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const source = resolve(root, "public");
const target = resolve(root, "dist");

if (existsSync(source)) {
  cpSync(source, target, { recursive: true });
  console.log("[build] copied public/ assets to dist/");
}
