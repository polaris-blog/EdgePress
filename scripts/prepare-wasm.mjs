/**
 * Copies the asyncify QuickJS wasm out of node_modules into the project.
 *
 * Wrangler's esbuild pass only bundles `.wasm` files it can see inside the
 * project (rower packages' wasm exports are not given a loader), and Workers
 * cannot compile wasm from bytes at runtime, so `CompiledWasm` needs a project
 * relative file. The copy is generated, not tracked (`src/worker/vendor/*.wasm`).
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const source = join(process.cwd(), "node_modules/@jitl/quickjs-wasmfile-release-asyncify/dist/emscripten-module.wasm");
const target = join(process.cwd(), "src/worker/vendor/quickjs-asyncify.wasm");

if (!existsSync(source)) {
  console.error(`[wasm] missing ${source}; run npm install first.`);
  process.exit(1);
}
mkdirSync(dirname(target), { recursive: true });
copyFileSync(source, target);
console.log("[wasm] prepared src/worker/vendor/quickjs-asyncify.wasm");
