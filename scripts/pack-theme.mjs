/**
 * Packs a theme directory into an installable `.zip` for the admin UI.
 *
 *   node scripts/pack-theme.mjs themes/paper [dist/paper.zip]
 *
 * The archive is a plain deflate ZIP that can also be opened by the OS, so it
 * doubles as the editable source bundle. Text only: single files are validated
 * as UTF-8, and themes are still limited to 600KB of text.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";

const directory = process.argv[2];
if (!directory) {
  console.error("Usage: node scripts/pack-theme.mjs <themes/my-theme> [output.zip]");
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

const SKIP = new Set(["README.md", ".DS_Store"]);
const files = [];
let total = 0;

function walk(current) {
  for (const entry of readdirSync(current)) {
    if (SKIP.has(entry) || entry.startsWith(".")) continue;
    const full = join(current, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full);
      continue;
    }
    const buffer = readFileSync(full);
    if (buffer.includes(0)) {
      console.error(`Binary file is not supported in theme packages: ${relative(root, full)}`);
      process.exit(1);
    }
    const content = buffer.toString("utf8");
    total += content.length;
    files.push({ name: relative(root, full).split("\\").join("/"), content, mtime: stats.mtime });
  }
}

walk(root);

if (total > 600_000) {
  console.error(`Theme exceeds 600KB of text (${total} characters).`);
  process.exit(1);
}

for (const [key, path] of Object.entries(manifest.templates ?? {})) {
  if (!files.some((file) => file.name === path)) {
    console.error(`Template "${key}" points to missing file "${path}".`);
    process.exit(1);
  }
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

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.content, "utf8");
    const compressed = deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);
    const stamp = dosTimestamp(entry.mtime);
    const flags = /[^\x00-\x7f]/.test(entry.name) ? 0x0800 : 0;

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);

    locals.push(local, compressed);
    centrals.push(central);
    offset += local.length + compressed.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, ...centrals, eocd]);
}

const archive = buildZip(files);
const output = resolve(process.cwd(), process.argv[3] ?? `${manifest.id ?? basename(root)}.zip`);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, archive);

console.error(
  `Packed ${files.length} files (${(total / 1024).toFixed(1)} KB text, ${(archive.length / 1024).toFixed(1)} KB zip) into ${output}`,
);
