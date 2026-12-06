import { describe, expect, it } from "vitest";
import {
  MAX_IMAGE_LIST,
  resolveConfig,
  sanitizeFlatConfig,
  validateConfigSchema,
  type ConfigSetting,
} from "../src/shared/config";

const schema: Record<string, ConfigSetting> = {
  primaryColor: { type: "color", default: "#f6821f", label: "主色" },
  showAuthor: { type: "boolean", default: true },
  cacheTtl: { type: "number", default: 1800 },
  token: { type: "text", default: "" },
  mode: { type: "select", default: "a", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }] },
  heroImages: { type: "images", default: [], label: "首页横幅" },
};

describe("resolveConfig", () => {
  it("falls back to defaults for missing or invalid values", () => {
    const resolved = resolveConfig(schema, {
      primaryColor: "not-a-color",
      showAuthor: "true",
      cacheTtl: "60",
      mode: "zzz",
    });
    expect(resolved).toEqual({
      primaryColor: "#f6821f",
      showAuthor: true,
      cacheTtl: 60,
      token: "",
      mode: "a",
      heroImages: [],
    });
  });

  it("keeps valid values and drops keys outside the schema", () => {
    const resolved = resolveConfig(schema, { primaryColor: "#123456", unknownKey: "x", token: "abc" });
    expect(resolved.primaryColor).toBe("#123456");
    expect(resolved.token).toBe("abc");
    expect("unknownKey" in resolved).toBe(false);
  });

  it("validates and caps image lists", () => {
    const resolved = resolveConfig(schema, {
      heroImages: ["/media/a.jpg", "https://cdn.example.com/b.jpg", "javascript:alert(1)", "", "//evil.example/c.jpg"],
    });
    expect(resolved.heroImages).toEqual(["/media/a.jpg", "https://cdn.example.com/b.jpg"]);

    const many = Array.from({ length: 9 }, (_, index) => `/media/${index}.jpg`);
    expect((resolveConfig(schema, { heroImages: many }).heroImages as string[]).length).toBe(MAX_IMAGE_LIST);
  });

  it("handles non-object input", () => {
    expect(resolveConfig(schema, null).showAuthor).toBe(true);
    expect(resolveConfig(undefined, { a: 1 })).toEqual({});
  });
});

describe("validateConfigSchema", () => {
  it("accepts a well formed manifest schema", () => {
    const result = validateConfigSchema(schema);
    expect(result.ok).toBe(true);
    expect(Object.keys(result.schema)).toHaveLength(6);
    expect(result.schema.mode.options).toHaveLength(2);
    expect(result.schema.heroImages.default).toEqual([]);
  });

  it("drops entries without a default that matches their type", () => {
    const result = validateConfigSchema({
      brokenNumber: { type: "number", default: "nope" },
      brokenImages: { type: "images", default: "/media/a.jpg" },
      noType: { default: true },
      good: { type: "boolean", default: false },
    });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.schema)).toEqual(["good"]);
    expect(result.errors.join(" ")).toContain("brokenNumber");
  });

  it("sanitises image defaults and keeps only allowed URLs", () => {
    const result = validateConfigSchema({
      heroImages: { type: "images", default: ["/media/a.jpg", "javascript:alert(1)"] },
    });
    expect(result.ok).toBe(true);
    expect(result.schema.heroImages.default).toEqual(["/media/a.jpg"]);
  });

  it("fills a select default from its options", () => {
    const result = validateConfigSchema({
      mode: { type: "select", default: "missing", options: [{ label: "A", value: "a" }] },
    });
    expect(result.ok).toBe(true);
    expect(result.schema.mode.default).toBe("a");
  });

  it("rejects non-object and oversized schemas", () => {
    expect(validateConfigSchema([1, 2]).ok).toBe(false);
    const many = Object.fromEntries(
      Array.from({ length: 25 }, (_, index) => [`k${index}`, { type: "text", default: "" }]),
    );
    expect(validateConfigSchema(many).ok).toBe(false);
  });
});

describe("sanitizeFlatConfig", () => {
  it("keeps flat primitives and drops nesting or oversized values", () => {
    const config = sanitizeFlatConfig({
      token: "abc",
      cacheTtl: 1800,
      enabled: true,
      nested: { a: 1 },
      long: "x".repeat(3000),
      "bad key": "x",
    });
    expect(config).toEqual({ token: "abc", cacheTtl: 1800, enabled: true });
  });

  it("returns an empty object for non-objects", () => {
    expect(sanitizeFlatConfig(null)).toEqual({});
    expect(sanitizeFlatConfig("x")).toEqual({});
    expect(sanitizeFlatConfig([1])).toEqual({});
  });
});
