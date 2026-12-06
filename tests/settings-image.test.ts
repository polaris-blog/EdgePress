import { describe, expect, it } from "vitest";
import { MAX_HERO_IMAGES, sanitizeImageUrl } from "../src/worker/repositories/settings";

describe("sanitizeImageUrl", () => {
  it("accepts absolute http(s) URLs and same-origin paths", () => {
    expect(sanitizeImageUrl("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
    expect(sanitizeImageUrl("http://cdn.example.com/a.png")).toBe("http://cdn.example.com/a.png");
    expect(sanitizeImageUrl("/media/2026/01/icon.png")).toBe("/media/2026/01/icon.png");
    expect(sanitizeImageUrl("  /media/a.png  ")).toBe("/media/a.png");
  });

  it("rejects empty values and protocol-relative or non-http schemes", () => {
    expect(sanitizeImageUrl("")).toBeNull();
    expect(sanitizeImageUrl("   ")).toBeNull();
    expect(sanitizeImageUrl("//evil.example/a.png")).toBeNull();
    expect(sanitizeImageUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeImageUrl("data:image/svg+xml;base64,AAAA")).toBeNull();
  });

  it("caps the stored length", () => {
    const long = `https://cdn.example.com/${"a".repeat(600)}.png`;
    expect(sanitizeImageUrl(long)?.length).toBe(500);
  });

  it("documents the hero image budget used by the settings route", () => {
    expect(MAX_HERO_IMAGES).toBe(5);
  });
});
