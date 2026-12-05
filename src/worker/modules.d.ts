/// <reference types="@cloudflare/workers-types" />

declare module "*.sql" {
  const content: string;
  export default content;
}

declare module "*.html" {
  const content: string;
  export default content;
}

declare module "*.css" {
  const content: string;
  export default content;
}

// wrangler's CompiledWasm rule turns `import x from "./x.wasm"` into a
// pre-compiled module (Cloudflare cannot compile wasm from bytes at runtime).
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
