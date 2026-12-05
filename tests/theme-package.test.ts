import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readThemeZip } from "../src/worker/theme/package";

interface TestFile {
  name: string;
  content: string | Uint8Array;
  store?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files: TestFile[]): ArrayBuffer {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const raw = typeof file.content === "string" ? encoder.encode(file.content) : file.content;
    const compressed = file.store ? raw : new Uint8Array(deflateRawSync(raw));
    const method = file.store ? 0 : 8;
    const crc = crc32(raw);

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, method, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, compressed.length, true);
    localView.setUint32(22, raw.length, true);
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, compressed.length, true);
    centralView.setUint32(24, raw.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    parts.push(local, compressed);
    centrals.push(central);
    offset += local.length + compressed.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(8, files.length, true);
  eocdView.setUint16(10, files.length, true);
  eocdView.setUint32(12, centralSize, true);
  eocdView.setUint32(16, offset, true);

  const all = [...parts, ...centrals, eocd];
  const output = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let cursor = 0;
  for (const part of all) {
    output.set(part, cursor);
    cursor += part.length;
  }
  return output.buffer;
}

const manifest = JSON.stringify({
  id: "my-theme",
  name: "My Theme",
  version: "1.0.0",
  templates: { index: "templates/index.html" },
  settings: {},
  defaults: {},
});

describe("readThemeZip", () => {
  it("reads theme.json and text files from the archive root", async () => {
    const archive = buildZip([
      { name: "theme.json", content: manifest },
      { name: "templates/index.html", content: "<h1>{{ site.title }}</h1>" },
      { name: "assets/style.css", content: "body{color:#000}", store: true },
    ]);

    const { manifest: parsed, files } = await readThemeZip(archive);
    expect(parsed.id).toBe("my-theme");
    expect(files["templates/index.html"]).toContain("site.title");
    expect(files["assets/style.css"]).toBe("body{color:#000}");
    expect(files["theme.json"]).toBeUndefined();
  });

  it("strips a single wrapping directory", async () => {
    const archive = buildZip([
      { name: "paper/theme.json", content: manifest },
      { name: "paper/templates/index.html", content: "index" },
      { name: "paper/assets/style.css", content: "css" },
      { name: "paper/", content: "" },
    ]);

    const { files } = await readThemeZip(archive);
    expect(Object.keys(files).sort()).toEqual(["assets/style.css", "templates/index.html"]);
  });

  it("ignores macOS metadata entries", async () => {
    const archive = buildZip([
      { name: "theme.json", content: manifest },
      { name: "templates/index.html", content: "index" },
      { name: "__MACOSX/templates/._index.html", content: "junk" },
      { name: ".DS_Store", content: "junk" },
    ]);

    const { files } = await readThemeZip(archive);
    expect(files["templates/index.html"]).toBe("index");
    expect(Object.keys(files)).toHaveLength(1);
  });

  it("rejects archives without theme.json", async () => {
    const archive = buildZip([{ name: "templates/index.html", content: "index" }]);
    await expect(readThemeZip(archive)).rejects.toThrow(/theme\.json/);
  });

  it("rejects path traversal entries", async () => {
    const archive = buildZip([
      { name: "theme.json", content: manifest },
      { name: "../evil.html", content: "x" },
    ]);
    await expect(readThemeZip(archive)).rejects.toThrow(/非法文件路径/);
  });

  it("rejects binary files", async () => {
    const archive = buildZip([
      { name: "theme.json", content: manifest },
      { name: "assets/logo.png", content: new Uint8Array([0x89, 0x50, 0x00, 0xff]) },
    ]);
    await expect(readThemeZip(archive)).rejects.toThrow(/UTF-8/);
  });

  it("rejects non-zip input", async () => {
    await expect(readThemeZip(new TextEncoder().encode("not a zip").buffer)).rejects.toThrow(/ZIP/);
  });

  it("reads archives produced by scripts/pack-theme.mjs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "edgepress-theme-"));
    const output = join(dir, "paper.zip");
    try {
      execFileSync(process.execPath, ["scripts/pack-theme.mjs", "themes/paper", output], {
        cwd: process.cwd(),
        stdio: "pipe",
      });
      const buffer = readFileSync(output);
      const archive = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
      const { manifest: parsed, files } = await readThemeZip(archive);
      expect(parsed.id).toBe("paper");
      expect(files["templates/index.html"]).toContain('{% extends "templates/layout.html" %}');
      expect(files["assets/style.css"].length).toBeGreaterThan(1000);
      expect(files["theme.json"]).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects malformed theme.json", async () => {
    const archive = buildZip([{ name: "theme.json", content: "{oops" }]);
    await expect(readThemeZip(archive)).rejects.toThrow(/不是合法 JSON/);
  });
});
