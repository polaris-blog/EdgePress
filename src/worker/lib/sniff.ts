/**
 * Content sniffing for media uploads.
 *
 * The browser-supplied `File.type` is attacker controlled, so the declared
 * MIME is only used as a filter: the leading bytes must agree with it before
 * anything is written to R2. This keeps HTML, scripts and other active content
 * out of the bucket even when a client lies about the type.
 */

function ascii(bytes: Uint8Array, start: number, length: number): string {
  const end = Math.min(bytes.length, start + length);
  let out = "";
  for (let index = start; index < end; index += 1) out += String.fromCharCode(bytes[index]);
  return out;
}

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((byte, index) => bytes[index] === byte);
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

function isGif(bytes: Uint8Array): boolean {
  const header = ascii(bytes, 0, 4);
  return header === "GIF8";
}

function isWebp(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP";
}

/** ISO-BMFF container: `ftyp` box whose brand (or compatible brands) is AVIF. */
function isAvif(bytes: Uint8Array): boolean {
  if (ascii(bytes, 4, 4) !== "ftyp") return false;
  return /avif|avis|mif1|msf1/.test(ascii(bytes, 8, 32));
}

/** The spec allows a small amount of junk before the `%PDF-` header. */
function isPdf(bytes: Uint8Array): boolean {
  return ascii(bytes, 0, Math.min(bytes.length, 1024)).includes("%PDF-");
}

const DETECTORS: { mime: string; match: (bytes: Uint8Array) => boolean }[] = [
  { mime: "image/png", match: (bytes) => startsWith(bytes, PNG) },
  { mime: "image/jpeg", match: (bytes) => startsWith(bytes, JPEG) },
  { mime: "image/gif", match: isGif },
  { mime: "image/webp", match: isWebp },
  { mime: "image/avif", match: isAvif },
  { mime: "application/pdf", match: isPdf },
];

/** Returns the detected MIME type, or null when the bytes match nothing known. */
export function sniffMime(bytes: Uint8Array): string | null {
  for (const detector of DETECTORS) {
    if (detector.match(bytes)) return detector.mime;
  }
  return null;
}

/** True when the file content agrees with the type declared by the client. */
export function matchesDeclaredMime(bytes: Uint8Array, declared: string): boolean {
  return sniffMime(bytes) === declared;
}
